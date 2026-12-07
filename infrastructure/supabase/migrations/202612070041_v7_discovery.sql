create table app_private.v7_preferences (
  user_id uuid primary key references public.profiles on delete cascade,
  discoverable boolean not null default false,
  other_activities boolean not null default false,
  check(discoverable or not other_activities)
);
alter table app_private.v7_preferences enable row level security;
revoke all on app_private.v7_preferences from public,anon,authenticated;

-- Reuse the consented route worker and its budget for nearby V7 candidates.
alter table app_private.group_route_requests add column v7 boolean not null default false;

create or replace function app_private.group_route_authorized(q app_private.group_route_requests) returns boolean
language sql stable set search_path='' as $$
  select case when q.v7 and q.group_id is null then q.expires_at>now() and q.owner_id in (q.from_id,q.to_id)
    and exists(select 1 from app_private.v7_preferences p
      where p.user_id=case when q.owner_id=q.from_id then q.to_id else q.from_id end and p.discoverable)
    and app_private.route_pair_state(q.from_id,q.to_id) in ('checking','ready')
  else (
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
  end
$$;

create function app_private.v7_queue_routes(viewer uuid,focus uuid) returns void
language sql volatile set search_path='' as $$
  insert into app_private.group_route_requests(owner_id,from_id,to_id,expires_at,v7)
  select viewer,least(viewer,l.user_id),greatest(viewer,l.user_id),now()+interval '5 minutes',true
  from public.user_locations self cross join public.app_config c
  join public.user_locations l on extensions.st_dwithin(self.point,l.point,c.prefilter_m)
  join app_private.v7_preferences p on p.user_id=l.user_id and p.discoverable
  where not app_private.mock() and app_private.transit_consented(viewer) and self.user_id=viewer
    and l.user_id<>viewer and (focus is null or l.user_id=focus)
    and app_private.route_pair_state(viewer,l.user_id)='checking'
    and not exists(select 1 from app_private.group_route_requests q where q.owner_id=viewer and q.expires_at>now()
      and q.from_id=least(viewer,l.user_id) and q.to_id=greatest(viewer,l.user_id))
  order by extensions.st_distance(self.point,l.point),l.user_id limit 6
  on conflict(owner_id,from_id,to_id) do update set expires_at=excluded.expires_at,requested_at=now(),v7=true,group_id=null
  where app_private.group_route_requests.expires_at<=now();
$$;

create function app_private.v7_audience(viewer uuid,target uuid) returns text
language sql stable set search_path='' as $$
  select case when app_private.met(viewer,target) then 'met' else 'new' end
$$;

create function app_private.v7_pair(a uuid,b uuid) returns boolean
language sql stable set search_path='' as $$
  select a<>b and coalesce(app_private.route_pair_state(a,b)='ready',false)
$$;

create function app_private.v7_profile(viewer uuid,target uuid) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('id',p.user_id,'nickname',p.nickname,'region',p.region,'bio',p.bio,
    'photo',p.photo_path,'otherActivities',v.other_activities,'minutes',app_private.minutes(viewer,target),
    'interests',coalesce((select jsonb_agg(i.label order by i.label) from public.user_interests ui
      join public.interests i on i.id=ui.interest_id where ui.user_id=target),'[]'))
  from public.profiles p join app_private.v7_preferences v on v.user_id=p.user_id and v.discoverable
  where p.user_id=target and app_private.v7_pair(viewer,target)
$$;

-- The recipient can opt into additional activities. The proposal still needs individual consent.
create function app_private.v7_offers(viewer uuid,target uuid,aid text,why text,size int,
  starts timestamptz default null,ends timestamptz default null,area text default null,price int default null)
returns setof app_private.user_intents language sql stable set search_path='' as $$
  select i.* from app_private.user_intents i
  where i.user_id=target and i.method='offline' and i.starts_at<=app_private.clock()
    and app_private.intent_publishable(i,app_private.v7_audience(viewer,target))
    and (aid is null or exists(select 1 from app_private.user_intent_activities t where t.intent_id=i.id and t.activity_id=aid))
    and (aid is null or i.combination='any' or
      (select count(*) from app_private.user_intent_activities t where t.intent_id=i.id)=1)
    and (why is null or i.purpose=why) and (size is null or size between i.min_people and i.max_people)
    and (area is null or i.region is null or app_private.intent_normalize(i.region)=app_private.intent_normalize(area))
    and (price is null or i.budget_max is null or price<=i.budget_max)
    and (starts is null or i.duration_minutes is null or ends-starts>=make_interval(mins=>i.duration_minutes))
    and (starts is null or i.schedule_condition<>'required' or exists(
      select 1 from app_private.intent_slots(i.availability,i.timezone,starts,ends) slot
      where slot @> tstzrange(starts,ends,'[)')))
$$;

create function app_private.v7_proposable(viewer uuid,target uuid,aid text,why text,size int,
  starts timestamptz,ends timestamptz,area text,price int)
returns boolean language sql stable set search_path='' as $$
  select app_private.v7_pair(viewer,target) and coalesce((
    select v.discoverable and (exists(select 1 from app_private.v7_offers(viewer,target,aid,why,size,starts,ends,area,price))
      or (v.other_activities and not exists(
        select 1 from app_private.v7_offers(viewer,target,aid,why,null))))
    from app_private.v7_preferences v where v.user_id=target),false)
$$;

create function app_private.v7_options(viewer uuid,aid text,focus uuid,why text) returns jsonb
language sql stable set search_path='' as $$
  with shortlist as materialized (
    select p.user_id,p.nickname,p.region,p.photo_path,p.last_active,v.other_activities,app_private.minutes(viewer,p.user_id) as minutes
    from public.profiles p join app_private.v7_preferences v on v.user_id=p.user_id and v.discoverable
    join public.user_locations l on l.user_id=p.user_id join public.user_locations self on self.user_id=viewer
    cross join public.app_config cfg
    where p.user_id<>viewer and (focus is null or p.user_id=focus)
      and extensions.st_dwithin(l.point,self.point,cfg.prefilter_m)
      and (aid is null or v.other_activities or exists(
        select 1 from app_private.user_intent_activities t join app_private.user_intents i on i.id=t.intent_id
        where t.activity_id=aid and i.user_id=p.user_id and i.status='active' and i.expires_at>app_private.clock()))
      and app_private.v7_pair(viewer,p.user_id)
    order by p.last_active desc,p.user_id limit 40
  ), ranked as (
    select s.user_id,s.minutes,s.last_active,jsonb_build_object('id',s.user_id,'nickname',s.nickname,
      'region',s.region,'photo',s.photo_path,'minutes',s.minutes,'otherActivities',s.other_activities,'offers',o.items,
      'matched',jsonb_array_length(o.items)>0) as item,jsonb_array_length(o.items)>0 as matched
    from shortlist s cross join lateral(
      select coalesce(jsonb_agg(app_private.intent_display(i) order by i.expires_at,i.id),'[]') items
      from app_private.v7_offers(viewer,s.user_id,aid,why,null) i) o
    where jsonb_array_length(o.items)>0 or s.other_activities or focus is not null
    order by matched desc,s.minutes,s.last_active desc,s.user_id limit 20
  )
  select coalesce(jsonb_agg(item order by matched desc,minutes,last_active desc,user_id),'[]') from ranked
$$;

create function public.v7_discovery(action text,body jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); aid text:=nullif(body->>'activity',''); focus uuid:=(body->>'person')::uuid;
  why text:=nullif(body->>'purpose','');
begin
  if uid is null or app_private.active(uid) is distinct from true then raise exception '가입 및 인증을 완료해 주세요.'; end if;
  if action is null or action not in ('settings','preferences','search','profile')
    or length(body::text)>1000 then raise exception '요청을 확인해 주세요.'; end if;
  perform app_private.limit_action(uid,'v7_discovery_'||action,case when action='preferences' then 12 else 90 end);
  if action='preferences' then
    perform app_private.lock_state();
    if jsonb_typeof(body->'discoverable') is distinct from 'boolean'
      or jsonb_typeof(body->'otherActivities') is distinct from 'boolean'
      or ((body->>'otherActivities')::boolean and not (body->>'discoverable')::boolean)
      then raise exception '공개 설정을 확인해 주세요.'; end if;
    insert into app_private.v7_preferences(user_id,discoverable,other_activities)
    values(uid,(body->>'discoverable')::boolean,(body->>'otherActivities')::boolean)
    on conflict(user_id) do update set discoverable=excluded.discoverable,other_activities=excluded.other_activities;
  end if;
  if action in ('settings','preferences') then
    return jsonb_build_object('discoverable',coalesce((select discoverable from app_private.v7_preferences where user_id=uid),false),
      'otherActivities',coalesce((select other_activities from app_private.v7_preferences where user_id=uid),false));
  end if;
  if aid is not null and not exists(select 1 from app_private.intent_activities where id=aid and active)
    then raise exception '지원하는 활동을 선택해 주세요.'; end if;
  if why is not null and not exists(select 1 from app_private.intent_policies where purpose=why and method='offline' and enabled)
    then raise exception '지원하는 만남 목적을 선택해 주세요.'; end if;
  perform app_private.v7_queue_routes(uid,focus);
  if action='profile' then
    return app_private.v7_profile(uid,focus) || jsonb_build_object('opportunities',app_private.v7_options(uid,aid,focus,why));
  end if;
  return app_private.v7_options(uid,aid,focus,why);
exception when data_exception then raise exception '검색 조건을 확인해 주세요.';
end $$;

revoke all on function app_private.v7_audience(uuid,uuid),app_private.v7_queue_routes(uuid,uuid),app_private.v7_pair(uuid,uuid),app_private.v7_profile(uuid,uuid),
  app_private.v7_offers(uuid,uuid,text,text,int,timestamptz,timestamptz,text,int),
  app_private.v7_proposable(uuid,uuid,text,text,int,timestamptz,timestamptz,text,int),
  app_private.v7_options(uuid,text,uuid,text),public.v7_discovery(text,jsonb) from public,anon,authenticated;
grant execute on function public.v7_discovery(text,jsonb) to authenticated;
