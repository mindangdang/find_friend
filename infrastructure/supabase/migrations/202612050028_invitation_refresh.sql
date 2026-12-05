create function app_private.invite_listed(gid uuid,sender_id uuid,target_id uuid) returns boolean
language sql stable set search_path='' as $$
  select app_private.active(target_id) and app_private.active(sender_id) and app_private.member(sender_id,gid)
    and exists(select 1 from public.groups g where g.id=gid and g.status not in ('EXPIRED','DISBANDED')
      and (g.deadline is null or g.deadline>app_private.clock() or g.first_verified_at is not null))
    and not exists(select 1 from public.group_members m where m.group_id=gid and m.left_at is null
      and app_private.discovery_blocked(target_id,m.user_id))
$$;

create function app_private.invite_members(gid uuid,target uuid) returns uuid[]
language sql stable set search_path='' as $$
  select array_append(coalesce(array_agg(m.user_id),'{}'),target)
  from public.group_members m where m.group_id=gid and m.left_at is null
$$;

create function public.invite_readiness(action text,body jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); gid uuid:=(body->>'groupId')::uuid; i public.group_invitations; members uuid[]; state text;
begin
  if uid is null or not app_private.active(uid) then raise exception '가입 및 인증을 완료해 주세요.'; end if;
  if action is distinct from 'refresh' then raise exception '지원하지 않는 요청이에요.'; end if;
  perform app_private.lock_state();
  perform app_private.limit_action(uid,'invite_readiness',12);
  select * into i from public.group_invitations where group_id=gid and invitee=uid and status='PENDING';
  if i is null or not app_private.invite_listed(gid,i.sender,uid)
    or app_private.member_count(gid)>=(select group_max from public.app_config) then
    return jsonb_build_object('state','unavailable');
  end if;
  members:=app_private.invite_members(gid,uid);
  -- Mock expiration exercises the same cache gate before regenerating local fixture routes.
  if app_private.mock() then
    with pairs as (
      select p.a,p.b from app_private.group_plan_pairs(members) p where p.state='unavailable'
        and app_private.active(p.a) and app_private.active(p.b)
        and app_private.ages_compatible(p.a,p.b) and not app_private.discovery_blocked(p.a,p.b)
    ), directions as (
      select a,b from pairs union all select b,a from pairs
    )
    insert into public.transit_time_cache as c(from_id,to_id,from_revision,to_revision,minutes,expires_at,provider)
    select x.user_id,y.user_id,x.revision,y.revision,
      least(135,12+round(extensions.st_distance(x.point,y.point)/440)::int+mod(get_byte(uuid_send(y.user_id),15)::int,12)),
      app_private.clock()+interval '365 days','mock'
    from directions d join public.user_locations x on x.user_id=d.a join public.user_locations y on y.user_id=d.b
    where extensions.st_dwithin(x.point,y.point,(select prefilter_m from public.app_config))
    on conflict(from_id,to_id) do update set from_revision=excluded.from_revision,to_revision=excluded.to_revision,
      minutes=excluded.minutes,expires_at=excluded.expires_at,provider='mock',route_status='OK',checked_at=now()
    where (c.from_revision,c.to_revision,c.provider) is distinct from (excluded.from_revision,excluded.to_revision,excluded.provider)
      or c.expires_at<=app_private.clock();
  end if;
  state:=app_private.group_plan_state(members);
  if state='checking' then
    delete from app_private.group_route_requests where owner_id=uid and expires_at<=now();
    if (select count(*) from (
      select from_id,to_id from app_private.group_route_requests where owner_id=uid
      union select a,b from app_private.group_plan_pairs(members) p where p.state='checking'
    ) all_pairs)>30 then
      raise exception '이동 시간 확인 요청이 많아요. 잠시 후 다시 시도해 주세요.';
    end if;
    insert into app_private.group_route_requests(owner_id,from_id,to_id,group_id,expires_at)
      select uid,p.a,p.b,gid,now()+interval '30 minutes'
      from app_private.group_plan_pairs(members) p where p.state='checking'
      on conflict(owner_id,from_id,to_id) do update set group_id=excluded.group_id,expires_at=excluded.expires_at
      where app_private.group_route_requests.group_id is distinct from excluded.group_id;
  end if;
  return jsonb_build_object('state',state);
end $$;

alter function public.app_query(text,jsonb) set schema app_private;
alter function app_private.app_query(text,jsonb) rename to app_query_v60;
revoke all on function app_private.app_query_v60(text,jsonb) from public,anon,authenticated,service_role;

create function public.app_query(action text,body jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); target uuid; original jsonb;
begin
  if action is null or action not in ('profile','invites','moderation') then
    return app_private.app_query_v60(action,body);
  end if;
  if uid is null or not app_private.active(uid) then raise exception '가입 및 인증을 완료해 주세요.'; end if;
  if action='profile' then
    perform app_private.limit_action(uid,'profile',60);
    target:=(body->>'id')::uuid;
    if not public.can_read_profile(target) then return null; end if;
    return app_private.profile_card(uid,target)||jsonb_build_object('inviteEligible',app_private.can_discover(uid)
      and app_private.receptive(target) and app_private.eligible(uid,target));
  elsif action='invites' then
    return (select coalesce(jsonb_agg(jsonb_build_object('id',g.id,'name',g.name,'description',g.description,
      'sender',case when public.can_read_profile(i.sender) then p.nickname end,
      'senderProfile',app_private.profile_card(uid,i.sender),'date',i.created_at,
      'routeState',case when app_private.member_count(g.id)>=(select group_max from public.app_config) then 'unavailable'
        else app_private.group_plan_state(app_private.invite_members(g.id,uid)) end,
      'members',(select coalesce(jsonb_agg(jsonb_build_object('id',mp.user_id,'nickname',mp.nickname)
        order by gm.joined_at,mp.user_id),'[]')
        from public.group_members gm join public.profiles mp using(user_id)
        where gm.group_id=g.id and gm.left_at is null and gm.user_id<>i.sender and app_private.eligible(uid,gm.user_id)))
      order by i.created_at desc),'[]') from public.group_invitations i join public.groups g on i.group_id=g.id
      join public.profiles p on p.user_id=i.sender where i.invitee=uid and i.status='PENDING'
      and app_private.invite_listed(g.id,i.sender,uid));
  end if;
  original:=app_private.app_query_v60(action,body);
  return jsonb_set(original,'{reports}',(select coalesce(jsonb_agg(r.item||jsonb_build_object('storyEvidence',e.text) order by r.ordinal),'[]')
    from jsonb_array_elements(original->'reports') with ordinality r(item,ordinal)
    left join app_private.story_report_evidence e on e.report_id=(r.item->>'id')::uuid and e.expires_at>app_private.clock()));
end $$;

revoke execute on function app_private.invite_listed(uuid,uuid,uuid),app_private.invite_members(uuid,uuid)
  from public,anon,authenticated;
revoke execute on function public.app_query(text,jsonb),public.invite_readiness(text,jsonb) from public,anon;
grant execute on function public.app_query(text,jsonb),public.invite_readiness(text,jsonb) to authenticated;

create or replace function app_private.group_route_authorized(q app_private.group_route_requests) returns boolean
language sql stable set search_path='' as $$
  select (
    q.expires_at>now() and exists(select 1 from public.group_invitations i
      where i.group_id=q.group_id and i.invitee=q.owner_id and i.status='PENDING'
        and app_private.invite_listed(i.group_id,i.sender,i.invitee))
    and not exists(select 1 from unnest(array[q.from_id,q.to_id]) x
      where x<>q.owner_id and not app_private.member(x,q.group_id))
  ) or (q.expires_at>now() and app_private.active(q.owner_id) and app_private.can_discover(q.owner_id)
    and (q.group_id is null or (app_private.member(q.owner_id,q.group_id) and exists(
      select 1 from public.groups g where g.id=q.group_id and g.status not in ('EXPIRED','DISBANDED')
        and (g.deadline is null or g.deadline>app_private.clock() or g.first_verified_at is not null))))
    and not exists(select 1 from unnest(array[q.from_id,q.to_id]) x where x<>q.owner_id and (
      app_private.discovery_blocked(q.owner_id,x)
      or not (
        app_private.member(x,q.group_id)
        or exists(select 1 from public.group_invitations i where i.group_id=q.group_id and i.invitee=x and i.status='PENDING')
        or (app_private.receptive(x) and app_private.eligible(q.owner_id,x))
      ))))
$$;

create or replace function public.claim_kakao_routes(uid uuid default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare day_seoul date:=(now() at time zone 'Asia/Seoul')::date; capacity int; response jsonb;
begin
  if app_private.mock() then return '[]'; end if;
  perform pg_advisory_xact_lock_shared(21437,1);
  if uid is not null then
    if not app_private.active(uid) or (not app_private.can_discover(uid) and not exists(
      select 1 from app_private.group_route_requests q where q.owner_id=uid and app_private.group_route_authorized(q))) or not app_private.transit_consented(uid) then return '[]'; end if;
    perform app_private.limit_action(uid,'kakao_route_refresh',3);
  end if;
  perform pg_advisory_xact_lock(21437,5);
  delete from app_private.group_route_requests where expires_at<=now();
  delete from app_private.route_leases where expires_at<now()-interval '1 day';
  insert into app_private.kakao_transit_budget values(day_seoul,0) on conflict do nothing;
  select least(6,300-requests) into capacity from app_private.kakao_transit_budget where day=day_seoul;
  if capacity=0 then return '[]'; end if;
  with group_queue as materialized (
    select q.from_id,q.to_id,min(q.requested_at) requested_at
    from app_private.group_route_requests q
    where (uid is null or q.owner_id=uid) and app_private.group_route_authorized(q)
      and app_private.route_pair_state(q.from_id,q.to_id)='checking'
    group by q.from_id,q.to_id
  ), origins as materialized (
    select c.user_id from app_private.kakao_transit_consent c
    where (uid is null or c.user_id=uid) and app_private.active(c.user_id) and app_private.can_discover(c.user_id)
    order by hashtext(c.user_id::text||date_trunc('hour',now())::text),c.user_id limit 32
  ), unordered as (
    select g.from_id a,g.to_id b,g.requested_at from group_queue g
    union all
    select least(d.a_id,d.b_id),greatest(d.a_id,d.b_id),null::timestamptz
    from origins o cross join lateral app_private.transit_pairs(o.user_id) d
  ), pairs as (
    select a,b,min(requested_at) requested_at from unordered group by a,b
  ), directions as (
    select a,b,requested_at from pairs union all select b,a,requested_at from pairs
  ), missing as materialized (
    select d.*,x.revision ar,y.revision br,x.point origin,y.point destination,
      row_number() over(partition by d.a order by d.requested_at nulls last,d.b) as origin_turn
    from directions d join public.user_locations x on x.user_id=d.a join public.user_locations y on y.user_id=d.b
    where not exists(select 1 from public.transit_time_cache c
      where (c.from_id,c.to_id,c.from_revision,c.to_revision)=(d.a,d.b,x.revision,y.revision)
        and c.provider='kakao' and c.expires_at>app_private.clock()+
          case when d.requested_at is null then interval '15 minutes' else interval '0' end)
      and not exists(select 1 from app_private.route_leases l where (l.from_id,l.to_id)=(d.a,d.b) and l.expires_at>now()
        and (l.from_revision,l.to_revision)=(x.revision,y.revision))
    order by d.requested_at nulls last,origin_turn,hashtext(d.a::text||date_trunc('hour',now())::text),d.a,d.b limit capacity
  ), leases as (
    insert into app_private.route_leases(from_id,to_id,from_revision,to_revision,expires_at,claimed_until)
      select a,b,ar,br,now()+interval '1 minute',now()+interval '20 seconds' from missing
    on conflict(from_id,to_id) do update set
      token=excluded.token,from_revision=excluded.from_revision,to_revision=excluded.to_revision,claimed_until=excluded.claimed_until,
      attempts=case when (app_private.route_leases.from_revision,app_private.route_leases.to_revision)
          is distinct from (excluded.from_revision,excluded.to_revision) then 1 else least(app_private.route_leases.attempts+1,8) end,
      expires_at=case when (app_private.route_leases.from_revision,app_private.route_leases.to_revision)
          is distinct from (excluded.from_revision,excluded.to_revision) then excluded.expires_at
        else now()+make_interval(mins=>least(60,(2^app_private.route_leases.attempts)::int)) end
    returning from_id,to_id,token
  )
  select coalesce(jsonb_agg(jsonb_build_object('fromId',m.a,'toId',m.b,'fromRevision',m.ar,'toRevision',m.br,'leaseId',l.token,
    'from',jsonb_build_object('lat',extensions.st_y(m.origin::extensions.geometry),'lon',extensions.st_x(m.origin::extensions.geometry)),
    'to',jsonb_build_object('lat',extensions.st_y(m.destination::extensions.geometry),'lon',extensions.st_x(m.destination::extensions.geometry))
  ) order by m.requested_at nulls last,m.origin_turn,m.a,m.b),'[]')
  into response from missing m join leases l on (m.a,m.b)=(l.from_id,l.to_id);
  update app_private.kakao_transit_budget set requests=requests+jsonb_array_length(response) where day=day_seoul;
  return response;
end $$;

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
        then raise exception '모임 가입 조건을 다시 확인해 주세요. 초대 화면에서 이동 시간을 새로 확인할 수 있어요.'; end if;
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
