create table app_private.group_route_requests (
  owner_id uuid not null references public.profiles on delete cascade,
  from_id uuid not null references public.user_locations on delete cascade,
  to_id uuid not null references public.user_locations on delete cascade,
  group_id uuid references public.groups on delete cascade,
  requested_at timestamptz not null default now(),
  expires_at timestamptz not null,
  primary key(owner_id,from_id,to_id),
  check(from_id<to_id)
);
alter table app_private.group_route_requests enable row level security;
create index group_routes_expiring on app_private.group_route_requests(expires_at);
create index group_routes_pair on app_private.group_route_requests(from_id,to_id);

create function app_private.route_pair_state(a uuid,b uuid) returns text
language sql stable set search_path='' as $$
  select case
    when not (app_private.active(a) and app_private.active(b)) or app_private.pair_blocked(a,b) then 'unavailable'
    when abs(app_private.age(a)-app_private.age(b))>c.age_gap then 'unavailable'
    when not extensions.st_dwithin(al.point,bl.point,c.prefilter_m) then 'too_far'
    when not (app_private.mock() or (app_private.transit_consented(a) and app_private.transit_consented(b))) then 'unavailable'
    when ab.route_status='NO_ROUTE' or ba.route_status='NO_ROUTE' then 'unavailable'
    when greatest(ab.minutes,ba.minutes)>c.transit_max then 'too_far'
    when ab.minutes is null or ba.minutes is null then case when app_private.mock() then 'unavailable' else 'checking' end
    else 'ready'
  end
  from public.user_locations al join public.user_locations bl on bl.user_id=b
  cross join public.app_config c
  cross join lateral (select case when app_private.mock() then 'mock' else 'kakao' end as provider) p
  left join public.transit_time_cache ab on (ab.from_id,ab.to_id,ab.from_revision,ab.to_revision)=(a,b,al.revision,bl.revision)
    and ab.expires_at>app_private.clock() and ab.provider=p.provider
  left join public.transit_time_cache ba on (ba.from_id,ba.to_id,ba.from_revision,ba.to_revision)=(b,a,bl.revision,al.revision)
    and ba.expires_at>app_private.clock() and ba.provider=p.provider
  where al.user_id=a
$$;

create function app_private.group_plan_members(uid uuid,gid uuid,targets uuid[]) returns uuid[]
language plpgsql stable set search_path='' as $$
declare members uuid[]; cap int; minimum int;
begin
  select group_max,group_min into cap,minimum from public.app_config;
  if not coalesce(app_private.active(uid) and app_private.can_discover(uid),false) then
    raise exception '새 친구는 E 모드에서만 초대할 수 있어요.';
  end if;
  if targets is null or array_position(targets,null) is not null
    or cardinality(targets)<>(select count(distinct x) from unnest(targets) x)
    or uid=any(targets) or (gid is null and cardinality(targets) not between minimum-1 and cap-1)
    or (gid is not null and cardinality(targets)<>1) then
    raise exception '모임에 초대할 친구를 확인해 주세요.';
  end if;
  if gid is not null then
    if not app_private.member(uid,gid) or not exists(select 1 from public.groups g where g.id=gid
      and g.status not in ('EXPIRED','DISBANDED') and (g.deadline is null or g.deadline>app_private.clock() or g.first_verified_at is not null))
    then raise exception '초대할 수 없는 모임이에요.'; end if;
    if exists(select 1 from public.group_invitations i where i.group_id=gid and i.invitee=any(targets))
      then raise exception '이 모임에서 이미 보낸 초대예요.'; end if;
    select array_agg(user_id) into members from (
      select m.user_id from public.group_members m where m.group_id=gid and m.left_at is null
      union select i.invitee from public.group_invitations i where i.group_id=gid and i.status='PENDING'
    ) current_plan;
    if members && targets then raise exception '이미 모임에 참가한 친구예요.'; end if;
  else
    members := array[uid];
  end if;
  if cardinality(members)+cardinality(targets)>cap then raise exception '모임 초대 인원이 가득 찼어요.'; end if;
  if exists(select 1 from unnest(targets) x where not coalesce(app_private.receptive(x) and app_private.eligible(uid,x) and not app_private.pair_blocked(uid,x),false))
    then raise exception '지금 초대를 받을 수 없는 친구예요.'; end if;
  return members||targets;
end $$;

create function app_private.group_plan_pairs(members uuid[]) returns table(a uuid,b uuid,state text)
language sql stable set search_path='' as $$
  select a,b,coalesce(app_private.route_pair_state(a,b),'unavailable')
  from unnest(members) a cross join unnest(members) b where a<b
$$;

create function app_private.group_plan_state(members uuid[]) returns text
language sql stable set search_path='' as $$
  select case when bool_or(state='too_far') then 'too_far'
    when bool_or(state='unavailable') then 'unavailable'
    when bool_or(state='checking') then 'checking' else 'ready' end
  from app_private.group_plan_pairs(members)
$$;

create function public.group_preflight(body jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); members uuid[]; plan_state text;
begin
  if uid is null then raise exception '로그인이 필요해요.'; end if;
  if (case when jsonb_typeof(body->'invitees')='array' then jsonb_array_length(body->'invitees') not between 1 and 5 else true end)
    then raise exception '모임에 초대할 친구를 확인해 주세요.'; end if;
  perform pg_advisory_xact_lock_shared(21437,1);
  perform app_private.limit_action(uid,'group_preflight',90);
  members:=app_private.group_plan_members(uid,(body->>'groupId')::uuid,
    array(select value::uuid from jsonb_array_elements_text(body->'invitees')));
  plan_state:=app_private.group_plan_state(members);
  if plan_state='checking' then
    perform pg_advisory_xact_lock(hashtextextended(uid::text,21521));
    delete from app_private.group_route_requests where owner_id=uid and expires_at<=now();
    if (select count(*) from (
      select from_id,to_id from app_private.group_route_requests where owner_id=uid
      union select a,b from app_private.group_plan_pairs(members) where state='checking'
    ) active_requests)>30 then
      raise exception '이동 시간 확인 요청이 많아요. 잠시 후 다시 시도해 주세요.';
    end if;
    insert into app_private.group_route_requests(owner_id,from_id,to_id,group_id,expires_at)
      select uid,a,b,(body->>'groupId')::uuid,now()+interval '30 minutes' from app_private.group_plan_pairs(members) where state='checking'
      on conflict(owner_id,from_id,to_id) do update set group_id=excluded.group_id
        where app_private.group_route_requests.group_id is distinct from excluded.group_id;
  end if;
  return jsonb_build_object('state',plan_state);
end $$;

create function app_private.require_group_plan(members uuid[]) returns void
language plpgsql stable set search_path='' as $$
begin
  case app_private.group_plan_state(members)
    when 'too_far' then raise exception '일부 친구가 이동 거리 조건을 충족하지 않아요.';
    when 'checking' then raise exception '선택한 친구들의 이동 시간을 확인하고 있어요.';
    when 'unavailable' then raise exception '이동 시간을 확인하지 못했어요. 다시 시도해 주세요.';
    else null;
  end case;
end $$;

revoke execute on function public.group_preflight(jsonb) from public,anon;
grant execute on function public.group_preflight(jsonb) to authenticated;
revoke execute on function app_private.route_pair_state(uuid,uuid),app_private.group_plan_members(uuid,uuid,uuid[]),
  app_private.group_plan_pairs(uuid[]),app_private.group_plan_state(uuid[]),app_private.require_group_plan(uuid[]) from public,anon,authenticated;

-- Validate behind the existing command locks even if the client skipped preflight.
create or replace function app_private.groups_action(uid uuid, action text, body jsonb) returns jsonb language plpgsql set search_path = '' as $$
declare gid uuid := (body->>'groupId')::uuid; target uuid; i public.group_invitations%rowtype; g public.groups%rowtype;
  m_id uuid; reply_to uuid; t timestamptz := app_private.clock(); c public.app_config%rowtype; member_total int;
begin
  select * into c from public.app_config;
  if action='create_group' then
    if not exists(select 1 from public.private_user_data where user_id=uid and social_mode='E')
      then raise exception 'E 모드에서 새 모임을 만들 수 있어요.'; end if;
    perform app_private.limit_action(uid,'create_group',6);
    if jsonb_typeof(body->'invitees') is distinct from 'array'
      then raise exception '모임에 초대할 친구를 2~5명 선택해 주세요.'; end if;
    if jsonb_array_length(body->'invitees') not between c.group_min-1 and c.group_max-1
      or (select count(distinct v) from jsonb_array_elements_text(body->'invitees') v) <> jsonb_array_length(body->'invitees')
      then raise exception '모임에 초대할 친구를 2~5명 선택해 주세요.'; end if;
    perform app_private.require_group_plan(app_private.group_plan_members(uid,null,
      array(select v::uuid from jsonb_array_elements_text(body->'invitees') v)));
    insert into public.groups(creator,name,description,created_at)
      values(uid,trim(body->>'name'),coalesce(trim(body->>'description'),''),t) returning id into gid;
    insert into public.group_members(group_id,user_id,joined_at,last_read_at) values(gid,uid,t,t);
    for target in select v::uuid from jsonb_array_elements_text(body->'invitees') v loop
      perform app_private.invite(uid,gid,target);
    end loop;
  elsif action='invite' then
    target:=(body->>'userId')::uuid;
    if not exists(select 1 from public.group_invitations where group_id=gid and invitee=target and status='PENDING'
      and sender=uid and app_private.member(uid,gid)) then
      perform app_private.require_group_plan(app_private.group_plan_members(uid,gid,array[target]));
      perform app_private.invite(uid,gid,target);
    end if;
  elsif action in ('accept_invite','decline_invite') then
    select * into i from public.group_invitations where group_id=gid and invitee=uid;
    if i.status is distinct from 'PENDING' then raise exception '응답할 수 있는 초대가 없어요.'; end if;
    if action='decline_invite' then
      update public.group_invitations set status='DECLINED' where group_id=gid and invitee=uid;
    else
      select * into g from public.groups where id=gid;
      if not app_private.invitation_open(gid,i.sender,uid)
        then raise exception '지금은 이 모임에 가입할 수 없어요.'; end if;
      update public.group_invitations set status='ACCEPTED' where group_id=gid and invitee=uid;
      insert into public.group_members(group_id,user_id,joined_at,last_read_at) values(gid,uid,t,t);
      perform app_private.event(uid,'group_invite_accepted',gid);
      member_total := app_private.member_count(gid);
      if member_total>=c.group_min and g.activated_at is null then
        update public.groups set status='ACTIVE',activated_at=t,deadline=t+make_interval(days=>c.first_meeting_days) where id=gid;
        perform app_private.system_message(gid,'모임이 시작됐어요. 14일 안에 첫 만남을 함께 준비해 보세요.');
        perform app_private.event(uid,'group_activated',gid);
      elsif g.activated_at is not null then
        perform app_private.system_message(gid,'새 구성원이 모임에 합류했어요.');
      end if;
    end if;
  elsif action in ('leave_group','send_message','mark_read') then
    if not app_private.member(uid,gid) then raise exception '모임 구성원만 이용할 수 있어요.'; end if;
    if action='leave_group' then
      if exists(select 1 from public.deposits d join public.meetings m on m.id=d.meeting_id where m.group_id=gid and d.user_id=uid and d.status in ('HELD','PAYMENT_PENDING'))
        then raise exception '진행 중인 약속 참석을 취소한 뒤 탈퇴해 주세요.'; end if;
      update public.group_members set left_at=t where group_id=gid and user_id=uid;
      if app_private.member_count(gid)=0 then
        update public.groups set status='DISBANDED' where id=gid;
      end if;
    elsif action='send_message' then
      if not app_private.open_group(gid) then raise exception '구성원이 3명 이상인 활성 모임에서 메시지를 보낼 수 있어요.'; end if;
      reply_to := (body->>'replyId')::uuid;
      if reply_to is not null and not exists(select 1 from public.messages
        where id=reply_to and group_id=gid and not app_private.pair_blocked(uid,author))
        then raise exception '이 메시지에는 답장할 수 없어요.'; end if;
      insert into public.messages(group_id,author,body,reply_id,created_at) values(gid,uid,trim(body->>'text'),reply_to,t)
      returning id into m_id;
      if not exists(select 1 from public.messages where author=uid and group_id=gid and id<>m_id) then perform app_private.event(uid,'first_message',gid); end if;
      insert into public.notifications(user_id,title,body,path,created_at,chat_author)
      select user_id,'새 그룹 메시지','모임에 새 메시지가 도착했어요.','/group/'||gid,t,uid
      from public.group_members where group_id=gid and left_at is null and user_id<>uid
        and not app_private.pair_blocked(user_id,uid);
      return jsonb_build_object('id',m_id);
    else
      update public.group_members set last_read_at=t where group_id=gid and user_id=uid;
    end if;
  end if;
  return jsonb_build_object('id',gid);
end $$;

create or replace function app_private.discovery(uid uuid, page_offset int, tag text, group_scope uuid) returns jsonb
language sql stable set search_path = '' as $$
  with ranked as (
    select p.user_id,
      c.w_transit * (1 - app_private.minutes(uid,p.user_id)::numeric/c.transit_max)
      + c.w_interest * coalesce(sim.shared::numeric/nullif(sim.total,0),0)
      + c.w_age * (1 - abs(app_private.age(uid)-app_private.age(p.user_id))::numeric/c.age_gap)
      + c.w_activity * greatest(0,1 - greatest(0,extract(epoch from app_private.clock()-p.last_active))/2592000) as score
    from public.user_locations l
    join public.user_locations nearby on nearby.user_id<>uid
    join public.profiles p on p.user_id=nearby.user_id
    cross join public.app_config c
    cross join lateral (
      select count(*) filter(where n=2) shared,count(*) total from (
        select count(*) n from public.user_interests where user_id in (uid,p.user_id) group by interest_id
      ) s
    ) sim
    where l.user_id=uid and extensions.st_dwithin(l.point,nearby.point,c.prefilter_m)
    and app_private.receptive(p.user_id) and app_private.eligible(uid,p.user_id)
    and (group_scope is null or (
      not app_private.member(p.user_id,group_scope)
      and not exists(select 1 from public.group_invitations i where i.group_id=group_scope and i.invitee=p.user_id)))
    and (tag is null or exists(
      select 1 from public.user_interests i where i.user_id=p.user_id and i.interest_id=tag))
    order by score desc,p.user_id limit 24 offset greatest(0,least(page_offset,100000))
  )
  select coalesce(jsonb_agg(app_private.profile_card(uid,user_id) order by score desc,user_id),'[]'::jsonb) from ranked
$$;
