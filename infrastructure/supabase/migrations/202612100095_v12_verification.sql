create table app_private.v12_identity_attempts (
  id uuid primary key default gen_random_uuid(),
  uid uuid not null unique references public.private_user_data(user_id) on delete cascade,
  created_at timestamptz not null default statement_timestamp(),
  expires_at timestamptz not null,
  phone_change boolean not null default false,
  verified_at timestamptz
);
create table app_private.v12_phone_change_windows (
  uid uuid primary key references public.private_user_data(user_id) on delete cascade,
  expires_at timestamptz not null
);
create table app_private.v12_face_submissions (
  uid uuid primary key references public.private_user_data(user_id) on delete cascade,
  photo text not null unique,
  consented_at timestamptz not null default statement_timestamp(),
  state text not null default 'PENDING' check(state in ('PENDING','VERIFIED','RETAKE')),
  reviewed_at timestamptz,
  reviewer uuid references auth.users on delete set null
);
create table app_private.v12_face_uploads (
  photo text primary key,
  uid uuid not null references public.private_user_data(user_id) on delete cascade,
  expires_at timestamptz not null default (statement_timestamp()+interval '15 minutes')
);
create table app_private.v12_photo_cleanup (photo text primary key);
alter table app_private.v12_identity_attempts enable row level security;
alter table app_private.v12_phone_change_windows enable row level security;
alter table app_private.v12_face_submissions enable row level security;
alter table app_private.v12_face_uploads enable row level security;
alter table app_private.v12_photo_cleanup enable row level security;

create function public.pilot_identity(actor uuid, operation text, attempt uuid default null, proof jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare pending app_private.v12_identity_attempts; phone text; environment text; birthday date;
  change_window timestamptz; old_digest bytea; new_digest bytea; verified_time timestamptz;
begin
  if operation='change_status' then
    return jsonb_build_object('available', app_private.v12_enabled('identity') and app_private.v12_member(actor)
      and exists(select 1 from app_private.v12_phone_change_windows where uid=actor and expires_at>statement_timestamp()));
  end if;
  if app_private.mock() or not app_private.v12_enabled('identity') then raise exception '본인인증 운영 설정을 확인해 주세요.'; end if;
  perform app_private.lock_state();
  perform app_private.limit_action(actor,'pilot_identity',12);
  select r.environment into environment from app_private.runtime r;
  select * into pending from app_private.v12_identity_attempts a where a.uid=actor;
  if (pending.id=attempt or attempt is null and operation='resolve') and pending.verified_at is not null
      and operation in ('resolve','finish') then
    return '{"verified":true}'::jsonb;
  end if;
  if operation='change_start' or pending.phone_change and operation in ('resolve','finish','failed') then
    select w.expires_at,u.birth_date into change_window,birthday from app_private.v12_phone_change_windows w
    join public.private_user_data u on u.user_id=w.uid
    where w.uid=actor and w.expires_at>statement_timestamp() and app_private.v12_member(actor);
    if not found then raise exception '고객지원에서 번호 변경 승인을 확인해 주세요.'; end if;
  elsif not exists(select 1 from public.private_user_data u join app_private.v12_policy_acceptances a on a.uid=u.user_id
    cross join app_private.v12_settings s where u.user_id=actor and u.identity_at is null and u.status='PENDING'
      and a.version=s.policy_version) then raise exception '약관 동의와 본인인증 상태를 확인해 주세요.'; end if;
  if operation in ('start','change_start') then
    if pending.id is null or pending.verified_at is not null or pending.expires_at<=statement_timestamp() then
      insert into app_private.v12_identity_attempts(uid,expires_at,phone_change)
        values(actor,least(statement_timestamp()+interval '15 minutes',change_window),operation='change_start')
        on conflict(uid) do update set id=excluded.id,created_at=excluded.created_at,expires_at=excluded.expires_at,
          phone_change=excluded.phone_change,verified_at=null
        returning * into pending;
    end if;
  elsif operation in ('resolve','finish','failed') then
    if pending.id is null or attempt is not null and pending.id<>attempt or pending.expires_at<=statement_timestamp()
      then raise exception '본인인증 요청이 만료됐어요. 다시 시작해 주세요.'; end if;
    if operation='failed' then
      delete from app_private.v12_identity_attempts where id=pending.id;
      return '{"verified":false}'::jsonb;
    elsif operation='finish' then
      if (proof->>'confirmedAt')::timestamptz is null
        or (proof->>'confirmedAt')::timestamptz not between pending.created_at-interval '5 seconds' and pending.expires_at
        or (proof->>'confirmedAt')::timestamptz > statement_timestamp()+interval '30 seconds'
        then raise exception '본인인증 확인 시간을 확인해 주세요.'; end if;
      phone:=app_private.normalize_contact_phone(proof->>'phone');
      if phone is null then raise exception '검증된 전화번호가 필요해요.'; end if;
      new_digest:=app_private.contact_digest(phone);
      if pending.phone_change then
        if birthday is distinct from (proof->>'birthday')::date then raise exception '기존 본인인증 정보와 일치하지 않아요.'; end if;
        select digest into strict old_digest from app_private.verified_contact_phones where user_id=actor;
        update app_private.verified_contact_phones set digest=new_digest where user_id=actor;
        verified_time:=app_private.clock();
        insert into public.identity_verifications(user_id,provider,reference,verified_at)
          values(actor,'portone_v2','pass-'||pending.id,verified_time);
        update public.private_user_data set identity_at=verified_time where user_id=actor;
        delete from app_private.v12_phone_change_windows where uid=actor;
        if old_digest<>new_digest then
          insert into public.discovery_revisions as r(viewer)
            select actor
            union
            select b.owner_id from app_private.contact_blocks b join public.profiles p on p.user_id=b.owner_id
            where b.digest in (old_digest,new_digest)
            on conflict(viewer) do update set revision=r.revision+1;
        end if;
        perform app_private.event(actor,'pilot_verified_phone_changed');
      else
        insert into app_private.verified_contact_phones(user_id,digest) values(actor,new_digest);
        perform public.record_identity(actor,'portone_v2','pass-'||pending.id,(proof->>'birthday')::date);
      end if;
      update app_private.v12_identity_attempts set verified_at=statement_timestamp() where id=pending.id;
      return '{"verified":true}'::jsonb;
    end if;
  else
    raise exception '본인인증 요청을 확인해 주세요.';
  end if;
  return jsonb_build_object('attempt',pending.id,'environment',environment,'phoneChange',pending.phone_change);
exception when unique_violation then
  raise exception '본인인증을 완료할 수 없어요. 기존 로그인 수단을 확인하거나 고객지원에 문의해 주세요.';
end $$;

-- Unbound relay callbacks are limited to legacy local setup. Pilot results come from the server lookup above.
alter function public.record_identity(uuid,text,text,date) rename to record_identity_before_pilot;
create function public.record_identity(uid uuid, provider text, ref text, birthday date) returns void
language plpgsql security definer set search_path='' as $$
begin
  if provider not in ('mock','portone_v2') and (select environment from app_private.runtime)<>'local' then
    raise exception '승인된 본인인증 공급자가 필요해요.';
  end if;
  perform public.record_identity_before_pilot(uid,provider,ref,birthday);
end $$;

alter function public.record_face(uuid,text,text,text) rename to record_face_before_pilot;
create function public.record_face(uid uuid, source text, ref text, photo text) returns void
language plpgsql security definer set search_path='' as $$
begin
  if source not in ('mock','operator_review') and (select environment from app_private.runtime)<>'local' then
    raise exception '승인된 얼굴 확인 방식이 필요해요.';
  end if;
  perform public.record_face_before_pilot(uid,source,ref,photo);
end $$;

-- All pilot images pass through the service-side content validation.
drop policy own_pending_upload on storage.objects;

create function public.pilot_profile_photo_readable(object_name text) returns boolean
language sql stable security definer set search_path='' as $$
  select auth.uid() is not null and (
    exists (
      select 1 from app_private.v12_face_submissions f join public.private_user_data u on u.user_id=f.uid
      where f.photo=object_name and f.state<>'RETAKE' and u.status in ('PENDING','ACTIVE') and f.uid=auth.uid()
    ) or exists (
      select 1 from public.profiles p join public.private_user_data u using(user_id)
      where p.photo_path=object_name and u.status in ('PENDING','ACTIVE')
        and (p.user_id=auth.uid() and u.face_at is not null
          or app_private.mock() and public.can_read_profile(p.user_id))
    )
  )
$$;

alter policy verified_photo_read on storage.objects using (
  bucket_id='profile-photos' and public.pilot_profile_photo_readable(name)
);

-- Existing program preview remains available for its separate legacy photo scope.
create or replace function public.can_read_experience_photo(object_name text) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.profiles p join app_private.experience_members m on p.user_id=m.uid
    where p.photo_path=object_name and app_private.experience_preview(m.cohort,auth.uid(),m.uid)
      and (app_private.mock() or not exists (
        select 1 from public.face_verifications f where f.photo_path=object_name and f.provider='operator_review'
      )))
$$;

create function public.pilot_profile_photo(actor uuid, operation text, object_name text default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare current_photo app_private.v12_face_submissions; previous_photo text; path text; available boolean;
begin
  if operation='cleanup' then
    with aged as (delete from app_private.v12_face_uploads where expires_at<=statement_timestamp() returning photo)
      insert into app_private.v12_photo_cleanup select photo from aged on conflict do nothing;
    return coalesce((select jsonb_agg(v.photo) from (select photo from app_private.v12_photo_cleanup order by photo limit 50) v),'[]');
  elsif operation='cleaned' then
    delete from app_private.v12_photo_cleanup where photo=object_name;
    return '{"ok":true}'::jsonb;
  end if;
  if actor is null or app_private.mock() then raise exception '계정을 확인해 주세요.'; end if;
  perform app_private.limit_action(actor,'pilot_face_photo',16);
  if operation<>'status' then perform app_private.lock_state(); end if;
  select * into current_photo from app_private.v12_face_submissions where uid=actor;
  available:=app_private.v12_enabled('face');
  if operation='status' then return jsonb_build_object('state',current_photo.state,'photo',current_photo.photo,'available',available); end if;
  if not available or not exists(select 1 from public.private_user_data where user_id=actor and status in ('PENDING','ACTIVE')
    and exists(select 1 from public.identity_verifications i where i.user_id=actor and i.verified_at=identity_at
      and i.provider='portone_v2')) then raise exception '본인인증과 사진 검토 설정을 확인해 주세요.'; end if;
  if operation='reserve' then
    path:=actor||'/'||gen_random_uuid()||'.jpg';
    insert into app_private.v12_face_uploads(photo,uid) values(path,actor);
    return jsonb_build_object('photo',path);
  elsif operation='publish' then
    if current_photo.photo=object_name then return '{"ok":true}'::jsonb; end if;
    delete from app_private.v12_face_uploads where photo=object_name and uid=actor and expires_at>statement_timestamp();
    if not found or not exists(select 1 from storage.objects where bucket_id='profile-photos' and name=object_name)
      then raise exception '저장된 사진을 찾을 수 없어요.'; end if;
    select p.photo_path into previous_photo from public.profiles p where p.user_id=actor;
    insert into app_private.v12_face_submissions(uid,photo) values(actor,object_name)
      on conflict(uid) do update set photo=excluded.photo,consented_at=excluded.consented_at,state='PENDING',reviewed_at=null,reviewer=null;
    update public.private_user_data set face_at=null where user_id=actor;
    update public.profiles set photo_path='pending:'||actor where user_id=actor;
    if previous_photo is not null and previous_photo<>object_name then
      insert into app_private.v12_photo_cleanup values(previous_photo) on conflict do nothing;
    end if;
    if current_photo.photo is not null and current_photo.photo<>object_name then
      insert into app_private.v12_photo_cleanup values(current_photo.photo) on conflict do nothing;
    end if;
    perform app_private.event(actor,'pilot_photo_submitted');
    return '{"ok":true}'::jsonb;
  end if;
  raise exception '사진 요청을 확인해 주세요.';
end $$;

create function public.pilot_face_review(action text, target uuid default null, photo text default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare who uuid:=auth.uid(); pending app_private.v12_face_submissions;
begin
  if not app_private.v12_admin(who) or not app_private.v12_enabled('face') or app_private.mock() then
    raise exception '얼굴 확인 운영 권한이 필요해요.';
  end if;
  perform app_private.limit_action(who,'pilot_face_review',30);
  if action='list' then
    return coalesce((select jsonb_agg(row) from (
      select f.uid,f.consented_at from app_private.v12_face_submissions f join public.private_user_data u on u.user_id=f.uid
      where f.state='PENDING' and u.status in ('PENDING','ACTIVE') and f.uid<>who order by f.consented_at limit 50
    ) row),'[]');
  end if;
  perform app_private.lock_state();
  select f.* into pending from app_private.v12_face_submissions f join public.private_user_data u on u.user_id=f.uid
    where f.uid=target and f.uid<>who and f.state='PENDING' and u.status in ('PENDING','ACTIVE');
  if pending.uid is null or photo is distinct from pending.photo then
    raise exception '검토가 필요한 최신 사진을 확인해 주세요.';
  end if;
  if action in ('approve_in_person','approve_video') then
    perform public.record_face(target,'operator_review','operator-'||gen_random_uuid(),pending.photo);
    update app_private.v12_face_submissions set state='VERIFIED',reviewed_at=statement_timestamp(),reviewer=who where uid=target;
    perform app_private.event(who,'pilot_face_'||action,target);
  elsif action='retake' then
    update app_private.v12_face_submissions set state='RETAKE',reviewed_at=statement_timestamp(),reviewer=who where uid=target;
    insert into app_private.v12_photo_cleanup values(pending.photo) on conflict do nothing;
    perform app_private.event(who,'pilot_face_retake',target);
  else
    raise exception '얼굴 확인 요청을 확인해 주세요.';
  end if;
  return '{"ok":true}'::jsonb;
end $$;

create function public.pilot_face_preview_for(actor uuid, target uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare path text;
begin
  -- The Edge Function verifies the signed access token and AAL2 before invoking this service-only RPC.
  if not app_private.is_admin(actor) or actor=target or not app_private.v12_enabled('face') or app_private.mock()
    then raise exception '얼굴 확인 운영 권한이 필요해요.'; end if;
  perform app_private.limit_action(actor,'pilot_face_preview',20);
  select f.photo into path from app_private.v12_face_submissions f join public.private_user_data u on u.user_id=f.uid
    where f.uid=target and f.state='PENDING' and u.status in ('PENDING','ACTIVE');
  if path is null then raise exception '검토할 사진이 없어요.'; end if;
  perform app_private.event(actor,'pilot_face_previewed',target);
  return jsonb_build_object('photo',path);
end $$;
revoke execute on function public.pilot_face_preview_for(uuid,uuid) from public,anon,authenticated;
grant execute on function public.pilot_face_preview_for(uuid,uuid) to service_role;

revoke execute on function public.pilot_identity(uuid,text,uuid,jsonb),public.pilot_profile_photo(uuid,text,text),
  public.pilot_profile_photo_readable(text),public.pilot_face_review(text,uuid,text),
  public.record_identity_before_pilot(uuid,text,text,date),public.record_face_before_pilot(uuid,text,text,text),
  public.record_identity(uuid,text,text,date),public.record_face(uuid,text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.pilot_identity(uuid,text,uuid,jsonb),public.pilot_profile_photo(uuid,text,text),
  public.record_identity(uuid,text,text,date),public.record_face(uuid,text,text,text) to service_role;
grant execute on function public.pilot_profile_photo_readable(text),public.pilot_face_review(text,uuid,text) to authenticated;
