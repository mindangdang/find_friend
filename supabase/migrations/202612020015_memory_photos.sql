insert into app_private.experience_flags(name) values ('memory_photos');
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('group-memories','group-memories',false,950000,array['image/jpeg']);

-- A photo begins as pending. Deletion hides the row before object cleanup is attempted.
create table app_private.memory_photos (
  id uuid primary key default gen_random_uuid(),
  meeting_id uuid references public.meetings on delete set null,
  owner_id uuid references public.private_user_data on delete set null,
  created_at timestamptz not null default now(),
  status text not null default 'PENDING' check(status in ('PENDING','READY','DELETED'))
);
create unique index memory_photo_one_per_attendee on app_private.memory_photos(meeting_id,owner_id) where status<>'DELETED';
create table app_private.memory_photo_reports (
  photo_id uuid references app_private.memory_photos on delete cascade,
  reporter uuid references public.private_user_data on delete cascade,
  created_at timestamptz not null default now(),
  primary key(photo_id,reporter)
);
alter table app_private.memory_photos enable row level security;
alter table app_private.memory_photo_reports enable row level security;

create function public.manage_memory_photo(actor uuid, mid uuid, photo uuid, operation text, consent boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $$
declare gid uuid; row app_private.memory_photos;
begin
  perform app_private.limit_action(actor,'memory_photo',30);
  if operation='delete' then
    update app_private.memory_photos set status='DELETED' where id=photo and owner_id=actor;
    return jsonb_build_object('allowed',found);
  end if;
  perform app_private.require_experience(actor,'memory_photos');
  perform app_private.require_experience(actor,'group_memories');
  if operation in ('list','reserve') then
    select group_id into gid from public.meetings where id=mid and verified_at is not null;
    if gid is null or not app_private.member(actor,gid) then raise exception '인증된 만남의 그룹 구성원만 이용할 수 있어요.'; end if;
    if operation='list' then
      return jsonb_build_object('canUpload',app_private.attended_verified(actor,mid) and not exists(
        select 1 from app_private.memory_photos where meeting_id=mid and owner_id=actor and status<>'DELETED'),
        'photos',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'mine',p.owner_id=actor) order by p.created_at,p.id)
          from app_private.memory_photos p where p.meeting_id=mid and p.status='READY' and p.owner_id is not null
            and app_private.member(p.owner_id,gid) and app_private.active(p.owner_id) and not app_private.pair_blocked(actor,p.owner_id)),'[]'::jsonb));
    end if;
    if consent is distinct from true or not app_private.attended_verified(actor,mid) then
      raise exception '본인 참석과 사진 속 인물의 공유 동의를 확인해 주세요.';
    end if;
    insert into app_private.memory_photos(meeting_id,owner_id) values(mid,actor)
      on conflict (meeting_id,owner_id) where status<>'DELETED' do nothing returning * into row;
    if row.id is null then raise exception '이 만남에는 한 사람당 한 장을 남길 수 있어요.'; end if;
    return jsonb_build_object('id',row.id);
  end if;
  select * into row from app_private.memory_photos where id=photo;
  select group_id into gid from public.meetings where id=row.meeting_id and verified_at is not null;
  if gid is null or row.owner_id is null or not app_private.active(row.owner_id) or not app_private.member(row.owner_id,gid)
    or not app_private.member(actor,gid) or app_private.pair_blocked(actor,row.owner_id) then
    return jsonb_build_object('allowed',false);
  end if;
  if operation='publish' and row.owner_id=actor and row.status='PENDING' then
    update app_private.memory_photos set status='READY' where id=photo and status='PENDING';
    return jsonb_build_object('allowed',found);
  end if;
  if row.status<>'READY' or operation not in ('read','report') then return jsonb_build_object('allowed',false); end if;
  if operation='report' then
    insert into app_private.memory_photo_reports(photo_id,reporter) values(photo,actor) on conflict do nothing;
  end if;
  return jsonb_build_object('allowed',true);
end $$;

create function public.pending_memory_photo_cleanup() returns uuid[] language sql security definer set search_path='' as $$
  select coalesce(array_agg(id),'{}'::uuid[]) from (
    select id from app_private.memory_photos where
      (status='DELETED' or owner_id is null or meeting_id is null or status='PENDING' and created_at<now()-interval '15 minutes')
      and (status<>'DELETED' or created_at<now()-interval '15 minutes') order by created_at,id limit 100
  ) due
$$;

create function public.finish_memory_photo_cleanup(photos uuid[]) returns void language sql security definer set search_path='' as $$
  delete from app_private.memory_photos where id=any(photos) and
    (status='DELETED' or owner_id is null or meeting_id is null or status='PENDING' and created_at<now()-interval '15 minutes')
$$;

revoke execute on function public.manage_memory_photo(uuid,uuid,uuid,text,boolean),
  public.pending_memory_photo_cleanup(),public.finish_memory_photo_cleanup(uuid[]) from public,anon,authenticated;
grant execute on function public.manage_memory_photo(uuid,uuid,uuid,text,boolean),
  public.pending_memory_photo_cleanup(),public.finish_memory_photo_cleanup(uuid[]) to service_role;
