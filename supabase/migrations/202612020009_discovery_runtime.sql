-- Provisioned separately by the local seed. Merely toggling the runtime flag cannot enable Mock.
create table app_private.local_fixture_authorization (
  singleton boolean primary key default true check(singleton)
);
alter table app_private.local_fixture_authorization enable row level security;
create or replace function app_private.mock() returns boolean language sql stable set search_path = '' as $$
  select coalesce((select mock from app_private.runtime where singleton),false)
    and exists(select 1 from app_private.local_fixture_authorization where singleton)
$$;
create or replace function app_private.clock() returns timestamptz language sql stable set search_path = '' as $$
  select coalesce((select test_now from app_private.runtime where singleton and app_private.mock()),statement_timestamp())
$$;

create function app_private.can_discover(uid uuid) returns boolean language sql stable set search_path = '' as $$
  select exists(select 1 from public.private_user_data where user_id=uid and social_mode='E')
$$;

create function app_private.transit_pairs(uid uuid) returns table(a_id uuid,b_id uuid,a_rev uuid,b_rev uuid,
  a_pt extensions.geography,b_pt extensions.geography)
language sql stable set search_path = '' as $$
  select a.user_id,b.user_id,a.revision,b.revision,a.point,b.point
  from public.user_locations a join public.user_locations b on a.user_id<>b.user_id
  cross join public.app_config c
  where a.user_id=uid and extensions.st_dwithin(a.point,b.point,c.prefilter_m)
    and app_private.receptive(b.user_id) and app_private.active(b.user_id)
    and abs(app_private.age(uid)-app_private.age(b.user_id))<=c.age_gap
    and not app_private.pair_blocked(uid,b.user_id)
$$;

create function app_private.discovery_page(uid uuid, page_offset int, tag text) returns jsonb
language sql stable set search_path = '' as $$
  with people as (
    select coalesce(jsonb_agg(
      (p.person-'gender') || jsonb_build_object(
        'minutes',ceil((p.person->>'minutes')::numeric/5)*5,
        'region',case when p.person->>'region' ~ '^[가-힣]{2,5}구$' then p.person->>'region'
          when p.person->>'region' ~ '^서울(특별시)? [가-힣]{2,5}구$' then split_part(p.person->>'region',' ',2)
          else '그 외 생활권' end
      ) order by p.position
    ),'[]'::jsonb) as members
    from jsonb_array_elements(app_private.recommendations(uid,page_offset,tag)) with ordinality p(person,position)
  )
  select jsonb_build_object('people',members,
    'nextOffset',case when jsonb_array_length(members)=24 and page_offset<480 then page_offset+24 end,
    'checkingRoutes',not app_private.mock() and exists(select 1 from app_private.transit_pairs(uid) p
      where (tag is null or exists(select 1 from public.user_interests i where i.user_id=p.b_id and i.interest_id=tag))
      and app_private.minutes(p.a_id,p.b_id) is null))
  from people
$$;

alter table app_private.route_leases add column attempts int not null default 1 check(attempts between 1 and 8);

revoke execute on function app_private.can_discover(uuid),
  app_private.transit_pairs(uuid),app_private.discovery_page(uuid,int,text) from public, anon, authenticated;

create or replace function app_private.invite(uid uuid,gid uuid,target uuid) returns void language plpgsql set search_path = '' as $$
declare g public.groups%rowtype;
begin
  if not app_private.can_discover(uid) then raise exception '새 친구는 E 모드에서만 초대할 수 있어요.'; end if;
  select * into g from public.groups where id=gid;
  if not app_private.member(uid,gid) or g.status in ('EXPIRED','DISBANDED')
    or (g.first_verified_at is null and g.deadline <= app_private.clock()) then raise exception '초대할 수 없는 모임이에요.'; end if;
  if exists(select 1 from public.group_invitations where group_id=gid and invitee=target and status='PENDING') then return; end if;
  if not app_private.receptive(target) then raise exception '지금 초대를 받을 수 없는 친구예요.'; end if;
  if not app_private.eligible(uid,target) or not app_private.group_all_eligible(gid,target)
    then raise exception '모든 구성원과 친구 조건이 맞아야 초대할 수 있어요.'; end if;
  perform app_private.limit_action(uid,'group_invite',24);
  if app_private.member_count(gid)+(select count(*) from public.group_invitations where group_id=gid and status='PENDING')
    >= (select group_max from public.app_config) then raise exception '모임 초대 인원이 가득 찼어요.'; end if;
  insert into public.group_invitations(group_id,invitee,sender,created_at) values(gid,target,uid,app_private.clock())
    on conflict(group_id,invitee) do nothing;
  if not found then raise exception '이 모임에서 이미 응답한 초대예요.'; end if;
  perform app_private.notice(target,'새 모임 초대',g.name,'/groups');
  perform app_private.event(uid,'group_invited',gid);
end $$;

create or replace function public.app_query(action text, body jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); answer jsonb; gid uuid; target uuid; page_offset int; filter_tag text;
begin
  if uid is null then raise exception '로그인이 필요해요.'; end if;
  if action='self' then return app_private.self(uid); end if;
  if action='interests' then return (select jsonb_agg(to_jsonb(i) order by label) from public.interests i); end if;
  if not app_private.active(uid) then raise exception '가입 및 인증을 완료해 주세요.'; end if;
  case action
    when 'recommendations', 'discovery_map' then
      perform app_private.limit_action(uid,'recommendations',45);
      if not app_private.can_discover(uid) then
        if action='recommendations' then return '[]'::jsonb; end if;
        raise exception 'E 모드에서 친구를 찾을 수 있어요.';
      end if;
      page_offset := coalesce((body->>'offset')::int,0);
      filter_tag := nullif(body->>'tag','');
      if page_offset not between 0 and 480 or length(filter_tag)>64
        then raise exception '검색 범위를 확인해 주세요.'; end if;
      if page_offset=0 then perform app_private.event(uid,'recommendations_viewed'); end if;
      answer := case when action='discovery_map' then app_private.discovery_page(uid,page_offset,filter_tag)
        else app_private.recommendations(uid,page_offset,filter_tag) end;
    when 'group_candidates' then
      gid := (body->>'id')::uuid;
      if not app_private.member(uid,gid) then raise exception '모임 구성원만 친구를 초대할 수 있어요.'; end if;
      perform app_private.limit_action(uid,'group_candidates',45);
      if not app_private.can_discover(uid) then return '[]'::jsonb; end if;
      page_offset := coalesce((body->>'offset')::int,0);
      if page_offset not between 0 and 480 or length(body->>'tag')>64 then raise exception '검색 범위를 확인해 주세요.'; end if;
      answer := case when exists(select 1 from public.groups g where g.id=gid and g.status not in ('EXPIRED','DISBANDED')
        and (g.deadline is null or g.deadline>app_private.clock() or g.first_verified_at is not null))
        and app_private.member_count(gid)+(select count(*) from public.group_invitations i where i.group_id=gid and i.status='PENDING')
          < (select group_max from public.app_config)
        then app_private.discovery(uid,page_offset,body->>'tag',gid) else '[]'::jsonb end;
    when 'profile' then
      perform app_private.limit_action(uid,'profile',60);
      target := (body->>'id')::uuid;
      if app_private.visible_person(uid,target) then
        answer := app_private.profile_card(uid,target) || jsonb_build_object('inviteEligible',app_private.receptive(target)
          and exists(select 1 from public.private_user_data where user_id=uid and social_mode='E'));
      end if;
    when 'groups' then
      answer := (select coalesce(jsonb_agg(app_private.group_card(uid,g.id) order by g.created_at desc),'[]'::jsonb)
        from public.groups g join public.group_members m on m.group_id=g.id where m.user_id=uid and m.left_at is null);
    when 'group' then answer := app_private.group_card(uid,(body->>'id')::uuid);
    when 'invites' then
      answer := (select coalesce(jsonb_agg(jsonb_build_object('id',g.id,'name',g.name,'description',g.description,
        'sender',p.nickname,'senderProfile',app_private.profile_card(uid,i.sender),'date',i.created_at,
        'members',(select coalesce(jsonb_agg(jsonb_build_object('id',mp.user_id,'nickname',mp.nickname)
          order by gm.joined_at,mp.user_id),'[]'::jsonb)
          from public.group_members gm join public.profiles mp using(user_id)
          where gm.group_id=g.id and gm.left_at is null and gm.user_id<>i.sender and app_private.eligible(uid,gm.user_id)))
        order by i.created_at desc),'[]'::jsonb) from public.group_invitations i join public.groups g on i.group_id=g.id
        join public.profiles p on p.user_id=i.sender where i.invitee=uid and i.status='PENDING'
        and app_private.invitation_open(g.id,i.sender,uid));
    when 'chat' then
      gid := (body->>'id')::uuid;
      if not public.can_read_group_chat(gid) then raise exception '모임 구성원만 대화를 볼 수 있어요.'; end if;
      answer := app_private.messages_for(uid,gid,(body->>'beforeAt')::timestamptz,(body->>'beforeId')::uuid);
    when 'meetings' then
      answer := (select coalesce(jsonb_agg(app_private.meeting_card(uid,m.id) order by m.starts_at nulls last,m.created_at desc),'[]'::jsonb)
        from public.meetings m where app_private.member(uid,m.group_id));
    when 'meeting' then answer := app_private.meeting_card(uid,(body->>'id')::uuid);
    when 'deposits' then
      answer := (select coalesce(jsonb_agg(jsonb_build_object('id',d.id,'meetingId',m.id,'title',m.title,'amount',d.amount,'version',d.version,
        'status',d.status,'dispute',(select status from public.disputes where deposit_id=d.id)) order by m.created_at desc,d.version desc),'[]'::jsonb)
        from public.deposits d join public.meetings m on m.id=d.meeting_id where d.user_id=uid);
    when 'blocks' then
      answer := (select coalesce(jsonb_agg(jsonb_build_object('id',p.user_id,'name',p.nickname)),'[]'::jsonb)
        from public.user_blocks b join public.profiles p on p.user_id=b.blocked where b.blocker=uid);
    when 'notifications' then
      answer := (select coalesce(jsonb_agg(to_jsonb(n)-array['user_id','push_processed_at','push_lease_until','push_attempts','chat_author'] order by created_at desc),'[]'::jsonb)
        from (select * from public.notifications where user_id=uid
          and app_private.can_read_notice(uid,title,chat_author) order by created_at desc limit 60) n);
    when 'moderation' then
      if not app_private.is_admin(uid) then raise exception '관리자 권한이 필요해요.'; end if;
      answer := jsonb_build_object('reports',(select coalesce(jsonb_agg(to_jsonb(r) order by created_at),'[]'::jsonb)
        from (select * from public.reports where status='OPEN' order by created_at limit 100) r),
        'disputes',(select coalesce(jsonb_agg(to_jsonb(d) order by created_at),'[]'::jsonb)
        from (select * from public.disputes where status='OPEN' order by created_at limit 100) d),
        'noShows',(select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) from (
          select d.id,m.title from public.deposits d join public.meetings m on m.id=d.meeting_id
          join public.meeting_participants p on (p.meeting_id,p.user_id,p.version)=(d.meeting_id,d.user_id,d.version)
          where d.status='UNDER_REVIEW' and p.state='REVIEW'
          and not exists(select 1 from public.disputes a where a.deposit_id=d.id and a.status='OPEN')
          order by m.starts_at limit 100) x));
    else raise exception '지원하지 않는 조회입니다.';
  end case;
  return answer;
end $$;

create or replace function public.claim_routes(uid uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare response jsonb;
begin
  if not app_private.active(uid) or app_private.mock() or not app_private.can_discover(uid) then return '[]'::jsonb; end if;
  perform app_private.limit_action(uid,'route_refresh',3);
  with pairs as (select * from app_private.transit_pairs(uid)
  ), directions as (
    select * from pairs union all select b_id,a_id,b_rev,a_rev,b_pt,a_pt from pairs
  ), missing as (
    select d.* from directions d where not exists(select 1 from public.transit_time_cache x
      where x.from_id=d.a_id and x.to_id=d.b_id and x.from_revision=d.a_rev and x.to_revision=d.b_rev and x.expires_at>now()+interval '1 day')
      and not exists(select 1 from app_private.route_leases x where x.from_id=d.a_id and x.to_id=d.b_id and x.expires_at>now())
    order by exists(
      select 1 from public.transit_time_cache x where (x.from_id,x.to_id,x.from_revision,x.to_revision)=(d.a_id,d.b_id,d.a_rev,d.b_rev)
        and x.expires_at>now()), a_id,b_id limit 12
  ), leases as (
    insert into app_private.route_leases(from_id,to_id,expires_at) select a_id,b_id,now()+interval '3 minutes' from missing
    on conflict(from_id,to_id) do update set
      attempts=least(app_private.route_leases.attempts+1,8),
      expires_at=now()+make_interval(mins=>least(180,3*(2^app_private.route_leases.attempts)::int))
    where app_private.route_leases.expires_at<=now()
    returning from_id,to_id
  )
  select coalesce(jsonb_agg(jsonb_build_object('fromId',m.a_id,'toId',m.b_id,'fromRevision',m.a_rev,'toRevision',m.b_rev,
    'from',jsonb_build_object('lat',extensions.st_y(m.a_pt::extensions.geometry),'lon',extensions.st_x(m.a_pt::extensions.geometry)),
    'to',jsonb_build_object('lat',extensions.st_y(m.b_pt::extensions.geometry),'lon',extensions.st_x(m.b_pt::extensions.geometry)))),'[]'::jsonb)
  into response from missing m join leases l on (m.a_id,m.b_id)=(l.from_id,l.to_id);
  return response;
end $$;

create or replace function public.store_route(a uuid,b uuid,ar uuid,br uuid,travel_minutes int) returns void language sql security definer set search_path = '' as $$
  with saved as (
  insert into public.transit_time_cache(from_id,to_id,from_revision,to_revision,minutes,expires_at)
  select a,b,ar,br,travel_minutes,now()+interval '7 days' from public.user_locations al,public.user_locations bl
  where al.user_id=a and bl.user_id=b and al.revision=ar and bl.revision=br and not app_private.mock()
  on conflict(from_id,to_id) do update set from_revision=excluded.from_revision,to_revision=excluded.to_revision,
    minutes=excluded.minutes,expires_at=excluded.expires_at
  returning from_id,to_id)
  delete from app_private.route_leases l using saved s where (l.from_id,l.to_id)=(s.from_id,s.to_id)
$$;
