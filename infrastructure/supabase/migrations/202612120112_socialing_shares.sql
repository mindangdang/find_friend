-- Shares remain inside the existing group privacy boundary. Image bytes use the private photo bucket.
create table app_private.socialing_shares (
  id uuid primary key default gen_random_uuid(),
  room uuid references public.groups on delete set null,
  author uuid references public.profiles on delete set null,
  note text check(length(btrim(note)) between 1 and 240),
  mission text check(mission in ('activity','expectation')),
  photo boolean not null default false,
  state text not null default 'PENDING' check(state in ('PENDING','READY','DELETED')),
  created_at timestamptz not null default app_private.clock(),
  check(photo or note is not null or state='DELETED'),
  check(not photo or note is null and mission is null)
);
create index socialing_shares_room on app_private.socialing_shares(room,created_at desc) where state='READY';
create index socialing_shares_photo_cleanup on app_private.socialing_shares(created_at) where photo and state<>'READY';
alter table app_private.socialing_shares enable row level security;
revoke all on app_private.socialing_shares from public,anon,authenticated;

create function app_private.socialing_share_room(who uuid,gid uuid) returns boolean
language sql stable set search_path='' as $$
  select app_private.friend_intro_complete(who,gid) and app_private.friend_room(who,gid) and exists(
    select 1 from app_private.friend_group_matches m join app_private.socialing_matches s on s.match=m.id
    where m.room=gid and m.state='ACTIVE')
$$;

create function app_private.socialing_share_visible(who uuid,s app_private.socialing_shares) returns boolean
language sql stable set search_path='' as $$
  select s.state='READY' and (not s.photo or s.created_at>app_private.clock()-interval '30 days') and s.author is not null and app_private.socialing_share_room(who,s.room)
    and (who=s.author or app_private.friend_room_pair(who,s.author,s.room))
    and not exists(select 1 from public.reports r where (r.reporter,r.target_group,r.target_user,r.reason)=
      (who,s.room,s.author,'소셜링 공유 신고 '||s.id) and r.status<>'DISMISSED')
$$;

create function public.socialing_shares(action text,body jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare who uuid:=auth.uid(); gid uuid:=(body->>'room')::uuid; sid uuid:=(body->>'id')::uuid;
  item app_private.socialing_shares; note_text text:=btrim(body->>'note'); mission_key text:=body->>'mission';
begin
  if jsonb_typeof(body) is distinct from 'object' or length(body::text)>1500
     or not app_private.socialing_share_room(who,gid) then raise exception '내 그룹에서 공유를 확인해 주세요.'; end if;
  if action='list' then
    return jsonb_build_object('items',(select coalesce(jsonb_agg(to_jsonb(v) order by v."createdAt" desc,v.id),'[]') from (
      select s.id,s.note,s.mission,s.photo,(s.author=who) mine,p.nickname author,s.created_at "createdAt"
      from app_private.socialing_shares s join public.profiles p on p.user_id=s.author
      where s.room=gid and app_private.socialing_share_visible(who,s) order by s.created_at desc,s.id limit 25
    ) v),'activity',(select c.id from app_private.friend_group_matches m join app_private.socialing_matches c0 on c0.match=m.id
      join app_private.socialing_catalog() c on c.id=c0.activity where m.room=gid));
  end if;
  perform app_private.lock_state();
  perform app_private.limit_action(who,'socialing_share',30);
  if not app_private.socialing_share_room(who,gid) then raise exception '내 그룹에서 공유를 확인해 주세요.'; end if;
  if action='post' then
    if sid is null or coalesce(length(note_text),0) not between 1 and 240
      or (mission_key is not null and mission_key not in ('activity','expectation')) then raise exception '240자까지 입력할 수 있어요.'; end if;
    if exists(select 1 from app_private.socialing_shares s where (s.id,s.author,s.room)=(sid,who,gid)) then return 'true'; end if;
    if (select count(*) from app_private.socialing_shares s where s.room=gid and s.author=who
      and s.created_at>app_private.clock()-interval '1 day' and not s.photo)>=8 then raise exception '오늘 공유 한도를 사용했어요.'; end if;
    insert into app_private.socialing_shares(id,room,author,note,mission,state) values(sid,gid,who,note_text,mission_key,'READY');
    perform app_private.event(who,case when mission_key is null then 'socialing_share_posted' else 'socialing_mission_posted' end,gid);
  elsif action='remove' then
    update app_private.socialing_shares set state='DELETED',note=null where (id,room,author)=(sid,gid,who);
    if not found then raise exception '내 공유만 삭제할 수 있어요.'; end if;
  elsif action='report' then
    if exists(select 1 from public.reports r where (r.reporter,r.target_group,r.reason)=
      (who,gid,'소셜링 공유 신고 '||sid)) then return 'true'; end if;
    select * into item from app_private.socialing_shares s where (s.id,s.room)=(sid,gid) and app_private.socialing_share_visible(who,s);
    if not found or item.author=who then raise exception '이 공유를 신고할 수 없어요.'; end if;
    insert into public.reports(reporter,target_group,target_user,reason,created_at)
      values(who,gid,item.author,'소셜링 공유 신고 '||sid,app_private.clock());
  else raise exception '공유 요청을 확인해 주세요.';
  end if;
  return 'true';
end $$;

create function public.socialing_photo(actor uuid,mid uuid,photo uuid,operation text,consent boolean default false) returns jsonb
language plpgsql security definer set search_path='' as $$
declare item app_private.socialing_shares;
begin
  if operation='cleanup' then
    return (select coalesce(jsonb_agg(s.id),'[]') from (
      select id from app_private.socialing_shares s0 where s0.photo and (s0.state='DELETED' or s0.author is null or s0.room is null or s0.created_at<
        app_private.clock()-case when s0.state='PENDING' then interval '15 minutes' else interval '30 days' end)
      order by s0.created_at limit 100) s);
  end if;
  if operation='cleaned' then
    delete from app_private.socialing_shares s where s.photo and s.id=socialing_photo.photo and
      (s.state='DELETED' or s.author is null or s.room is null or s.created_at<app_private.clock()-case when s.state='PENDING' then interval '15 minutes' else interval '30 days' end);
    return 'true';
  end if;
  if operation='reserve' then
    perform app_private.lock_state();
    perform app_private.limit_action(actor,'socialing_photo',20);
    if consent is distinct from true or not app_private.socialing_share_room(actor,mid)
      or (select count(*) from app_private.socialing_shares s where s.author=actor and s.photo
        and s.created_at>app_private.clock()-interval '1 day')>=3 then
      raise exception '공유 동의와 오늘 사진 한도를 확인해 주세요.';
    end if;
    insert into app_private.socialing_shares(room,author,photo) values(mid,actor,true) returning * into item;
    return jsonb_build_object('id',item.id);
  end if;
  select * into item from app_private.socialing_shares s where s.id=socialing_photo.photo and s.photo;
  if not found then return jsonb_build_object('allowed',false); end if;
  if operation='read' then return jsonb_build_object('allowed',app_private.socialing_share_visible(actor,item)); end if;
  if operation='delete' then
    update app_private.socialing_shares set state='DELETED' where id=socialing_photo.photo and author=actor;
    return jsonb_build_object('allowed',found);
  end if;
  if operation='publish' then
    perform app_private.lock_state();
    if item.author is distinct from actor or not app_private.socialing_share_room(actor,item.room) then
      return jsonb_build_object('allowed',false);
    end if;
    update app_private.socialing_shares set state='READY' where id=socialing_photo.photo and state='PENDING'
      and created_at>app_private.clock()-interval '15 minutes';
    if found then
      perform app_private.event(actor,'socialing_photo_posted',item.room);
      return jsonb_build_object('allowed',true);
    end if;
  end if;
  return jsonb_build_object('allowed',false);
end $$;

revoke all on function app_private.socialing_share_room(uuid,uuid),
  app_private.socialing_share_visible(uuid,app_private.socialing_shares),public.socialing_shares(text,jsonb),
  public.socialing_photo(uuid,uuid,uuid,text,boolean) from public,anon,authenticated;
grant execute on function public.socialing_shares(text,jsonb) to authenticated;
grant execute on function public.socialing_photo(uuid,uuid,uuid,text,boolean) to service_role;
