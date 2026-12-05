-- Recruitment is private by default. Consent belongs to a specific membership.
create unique index audit_recruitment_detail_hour on public.audit_logs
  (actor,entity,date_trunc('hour',created_at at time zone 'UTC')) where event='recruitment_detail';
create unique index audit_recruitment_discovery_hour on public.audit_logs
  (actor,event,date_trunc('hour',created_at at time zone 'UTC'))
  where event in ('recruitment_discovery','recruitment_discovery_without_invites');

create table app_private.group_recruitment_settings (
  group_id uuid primary key references public.groups on delete cascade,
  status text not null default 'CLOSED' check(status in ('CLOSED','OPEN','PAUSED')),
  activity_ids text[] not null default '{}' check(cardinality(activity_ids)<=5),
  area text,
  frequency text check(frequency in ('once','occasionally','weekly','several_weekly','undecided')),
  updated_at timestamptz not null default now()
);
create index recruitment_open on app_private.group_recruitment_settings(group_id)
  include(activity_ids,updated_at) where status='OPEN';
create index recruitment_activity on app_private.group_recruitment_settings using gin(activity_ids) where status='OPEN';

create table app_private.group_recruitment_consent (
  group_id uuid not null,
  user_id uuid not null,
  joined_at timestamptz not null,
  primary key(group_id,user_id),
  foreign key(group_id,user_id) references public.group_members on delete cascade
);

create table app_private.group_join_applications (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups on delete cascade,
  applicant_id uuid not null references public.profiles on delete cascade,
  intent_id uuid references app_private.user_intents on delete set null,
  criteria jsonb,
  message text check(length(message)<=120),
  state text not null default 'PENDING' check(state in ('PENDING','DECLINED','WITHDRAWN','INVALIDATED','EXPIRED')),
  approved_at timestamptz,
  resolved_at timestamptz,
  created_at timestamptz not null,
  expires_at timestamptz not null
);
create unique index recruitment_application_open on app_private.group_join_applications(group_id,applicant_id) where state='PENDING';
create index recruitment_application_mine on app_private.group_join_applications(applicant_id,created_at desc,id);
create index recruitment_application_group on app_private.group_join_applications(group_id,created_at desc,id);
create index recruitment_application_due on app_private.group_join_applications(expires_at) where state='PENDING' and resolved_at is null;
create index recruitment_application_intent on app_private.group_join_applications(intent_id) where intent_id is not null;

alter table app_private.group_recruitment_settings enable row level security;
alter table app_private.group_recruitment_consent enable row level security;
alter table app_private.group_join_applications enable row level security;
revoke all on app_private.group_recruitment_settings,app_private.group_recruitment_consent,app_private.group_join_applications from public,anon,authenticated;

create function app_private.recruitment_manager(gid uuid,uid uuid) returns boolean
language sql stable set search_path='' as $$
  select exists(select 1 from public.groups g where g.id=gid and g.creator=uid)
    and app_private.member(uid,gid) and app_private.active(uid) and app_private.can_discover(uid)
$$;

create function app_private.recruitment_opted_in(gid uuid) returns boolean
language sql stable set search_path='' as $$
  select not exists(select 1 from public.group_members m
    where m.group_id=gid and m.left_at is null
      and (not app_private.active(m.user_id) or not exists(
        select 1 from app_private.group_recruitment_consent c
        where (c.group_id,c.user_id,c.joined_at)=(m.group_id,m.user_id,m.joined_at))))
$$;

create function app_private.recruitment_members(gid uuid,uid uuid) returns uuid[]
language sql stable set search_path='' as $$
  select array_agg(person order by person) from (
    select m.user_id person from public.group_members m where m.group_id=gid and m.left_at is null
    union
    select uid where uid is not null
  ) p
$$;

create function app_private.recruitment_slots(gid uuid,except_user uuid default null) returns integer
language sql stable set search_path='' as $$
  select c.group_max-app_private.member_count(gid)-(select count(*)::int from public.group_invitations i
    where i.group_id=gid and i.status='PENDING' and i.invitee is distinct from except_user)
  from public.app_config c
$$;

create function app_private.recruitment_route_state(a uuid,b uuid) returns text
language sql stable set search_path='' as $$
  select case when state='unavailable' and app_private.mock() and app_private.active(a) and app_private.active(b)
      and app_private.ages_compatible(a,b) and not app_private.discovery_blocked(a,b)
      and exists(select 1 from public.user_locations x join public.user_locations y on y.user_id=b
        where x.user_id=a and extensions.st_dwithin(x.point,y.point,(select prefilter_m from public.app_config)))
      and not exists(select 1 from public.transit_time_cache c
        join public.user_locations x on (x.user_id,x.revision)=(c.from_id,c.from_revision)
        join public.user_locations y on (y.user_id,y.revision)=(c.to_id,c.to_revision)
        where (c.from_id,c.to_id) in ((a,b),(b,a)) and c.provider='mock'
          and c.expires_at>app_private.clock() and c.route_status='NO_ROUTE')
    then 'checking' else coalesce(state,'unavailable') end
  from (select app_private.route_pair_state(a,b) as state) r
$$;

create function app_private.recruitment_pair_states(members uuid[]) returns table(a uuid,b uuid,state text)
language sql stable set search_path='' as $$
  select a,b,app_private.recruitment_route_state(a,b) from unnest(members) a cross join unnest(members) b where a<b
$$;

create function app_private.recruitment_offer(i app_private.user_intents) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('activities',app_private.intent_terms(i.id),'combination',i.combination,
    'timezone',i.timezone,'availability',i.availability,'scheduleCondition',i.schedule_condition,
    'frequency',i.frequency,'frequencyCondition',i.frequency_condition,'purpose',i.purpose,'method',i.method,
    'durationMinutes',i.duration_minutes,'minPeople',i.min_people,'maxPeople',i.max_people,
    'region',i.region,'budgetMax',i.budget_max)
$$;

-- The shared planner can evaluate a scoped applicant offer without publishing it.
create function app_private.intent_group_plan_core(creator uuid,members uuid[],search jsonb,fixed text[],
  allowed_times tstzrange, supplied_by uuid, supplied jsonb) returns jsonb
language sql stable set search_path='' as $$
  with recursive params as materialized (
    select app_private.clock() as first_at,app_private.clock()+interval '14 days' as last_at,
      app_private.intent_keys(search->'activities') as keys,cardinality(members) as size,
      search->>'frequency' as frequency, search->>'frequencyCondition' as frequency_level,
      search->>'purpose' as purpose_value, search->>'scheduleCondition' as schedule,
      (search->>'durationMinutes')::int as minutes,
      coalesce((search->>'sameGender')::boolean,false) as same_gender
  ), people as (
    select row_number() over(order by member)::int as position,member
    from unnest(members) member where member<>creator
  ), options as (
    select fixed as keys where fixed is not null
    union all select params.keys from params where fixed is null and search->>'combination'='all'
    union all select array(select k from unnest(params.keys) with ordinality as terms(k,position)
      where mask & (1 << (position::int-1)) <> 0 order by k)
    from params cross join lateral generate_series(1,(1 << cardinality(params.keys))-1) mask
    where fixed is null and search->>'combination'='any'
  ), offers as materialized (
    select o.keys,p.position,i.frequency,i.frequency_condition,i.purpose,i.schedule_condition,i.duration_minutes,
      case when i.schedule_condition='required' and not isempty(w.slot) then w.slot
        else tstzrange(s.first_at,s.last_at,'[)') end as slot_range,
      i.region,i.budget_max
    from options o cross join params s cross join people p
    join app_private.user_intents i on i.user_id=p.member and i.status='active' and i.expires_at>s.first_at
      and s.size between i.min_people and i.max_people
    cross join lateral (select app_private.intent_keys(app_private.intent_terms(i.id)) as keys) offered
    left join lateral (select slot from app_private.intent_slots(i.availability,i.timezone,s.first_at,s.last_at) slot
      where i.schedule_condition='required') w on true
    where (p.member is distinct from supplied_by or supplied is null) and i.method='offline'
      and i.starts_at<=s.first_at and app_private.intent_visible(creator,i,'new')
      and o.keys<@offered.keys and (i.combination='any' or offered.keys<@o.keys)
      and (s.purpose_value is null or s.purpose_value=i.purpose)
      and (i.schedule_condition<>'required' or w.slot is not null)
      and (not s.same_gender or exists(select 1 from public.profiles a join public.profiles b on b.gender=a.gender
        where a.user_id=creator and b.user_id=p.member and a.gender in ('여성','남성')))
    union all
    select o.keys,p.position,supplied->>'frequency',supplied->>'frequencyCondition',chosen.purpose,supplied->>'scheduleCondition',
      (supplied->>'durationMinutes')::int,
      coalesce(w.slot,tstzrange(s.first_at,s.last_at,'[)')),supplied->>'region',(supplied->>'budgetMax')::int
    from options o cross join params s cross join people p
    cross join lateral (select distinct purpose from app_private.intent_policies policy
      where enabled and method='offline' and (supplied->>'purpose' is null or purpose=supplied->>'purpose')) chosen
    left join lateral (select slot from app_private.intent_slots(supplied->'availability',supplied->>'timezone',s.first_at,s.last_at) slot
      where supplied->>'scheduleCondition'='required') w on true
    where p.member=supplied_by and supplied is not null
      and s.size between coalesce((supplied->>'minPeople')::int,3) and coalesce((supplied->>'maxPeople')::int,6)
      and (supplied->>'headcount' is null or (supplied->>'headcount')::int=s.size)
      and (case when supplied->>'combination'='all' then app_private.intent_keys(supplied->'activities')<@o.keys
        else app_private.intent_keys(supplied->'activities')&&o.keys end)
      and (supplied->>'scheduleCondition'<>'required' or w.slot is not null)
      and (not coalesce((supplied->>'sameGender')::boolean,false) or not exists(
        select 1 from unnest(members) person join public.profiles other on other.user_id=person
        join public.profiles applicant on applicant.user_id=supplied_by
        where person<>supplied_by and (other.gender is distinct from applicant.gender
          or applicant.gender not in ('여성','남성'))))
      and (not s.same_gender or exists(select 1 from public.profiles a join public.profiles b on b.gender=a.gender
        where a.user_id=creator and b.user_id=p.member and a.gender in ('여성','남성')))
  ), windows as (
    select o.keys,0 as position,coalesce(initial.slot,tstzrange(s.first_at,s.last_at,'[)')) as slot_range,
      greatest(coalesce(s.minutes,0),15) as duration,
      case when s.frequency_level='required' then s.frequency end as required_frequency,
      case when s.frequency_level in ('preferred','required') then array[s.frequency] else '{}'::text[] end as known_frequencies,
      s.frequency_level='unknown' as unknown_frequency,s.schedule='required' as must_schedule,
      s.schedule='unknown' as unknown_schedule,
      search->>'region' as region,
      coalesce(s.purpose_value,chosen.purpose) as purpose
    from options o cross join params s
    cross join lateral (select distinct p.purpose from app_private.intent_policies p
      where p.enabled and p.method='offline' and (s.purpose_value is null or p.purpose=s.purpose_value)) chosen
    left join lateral (select slot from app_private.intent_slots(search->'availability',search->>'timezone',s.first_at,s.last_at) slot
      where s.schedule='required') initial on true
    where (s.schedule<>'required' or initial.slot is not null)
      and (search->>'headcount' is null or (search->>'headcount')::int=s.size)
    union
    select next.keys,next.position,prior.slot_range*next.slot_range,greatest(prior.duration,coalesce(next.duration_minutes,0)),
      coalesce(prior.required_frequency,case when next.frequency_condition='required' then next.frequency end),
      case when next.frequency_condition in ('preferred','required') then prior.known_frequencies||next.frequency else prior.known_frequencies end,
      prior.unknown_frequency or next.frequency_condition='unknown',
      prior.must_schedule or next.schedule_condition='required',
      prior.unknown_schedule or next.schedule_condition='unknown',coalesce(prior.region,next.region),prior.purpose
    from windows prior join offers next on next.keys=prior.keys and next.position=prior.position+1 and next.purpose=prior.purpose
    where prior.slot_range&&next.slot_range
      and (prior.region is null or next.region is null or app_private.intent_normalize(prior.region)=app_private.intent_normalize(next.region))
      and (prior.required_frequency is null or next.frequency_condition='flexible' or prior.required_frequency=next.frequency)
      and (next.frequency_condition<>'required' or
        (not prior.unknown_frequency and prior.known_frequencies <@ array[next.frequency]))
      and (not prior.must_schedule or next.schedule_condition<>'unknown')
      and (next.schedule_condition<>'required' or not prior.unknown_schedule)
  ), winner as (
    select w.keys,w.slot_range,w.must_schedule,w.duration,w.purpose from windows w cross join params s
    where position=s.size-1 and upper(slot_range)-lower(slot_range)>=make_interval(mins=>duration)
      and (allowed_times is null or (case when slot_range&&allowed_times
        then upper(slot_range*allowed_times)-lower(slot_range*allowed_times)>=make_interval(mins=>duration) else false end))
    order by cardinality(w.keys),w.keys,lower(w.slot_range),w.duration,w.purpose limit 1
  ) select jsonb_build_object('keys',w.keys,'purpose',w.purpose,
    'label',(select string_agg(v.label,' · ' order by v.label) from (
      select distinct coalesce(c.label,t.value->>'label',k) as label
      from unnest(w.keys) k left join app_private.intent_activities c on c.id=k
      left join lateral (select value from jsonb_array_elements(search->'activities') value
        where k='custom:'||app_private.intent_normalize(value->>'label') limit 1) t on true) v),
    'startsAt',case when w.must_schedule then lower(w.slot_range) end,'endsAt',case when w.must_schedule then upper(w.slot_range) end,
    'durationMinutes',w.duration)
  from winner w
$$;

create or replace function app_private.intent_group_plan(creator uuid,members uuid[],search jsonb,
  fixed text[] default null,allowed_times tstzrange default null) returns jsonb
language sql stable set search_path='' as $$
  select app_private.intent_group_plan_core(creator,members,search,fixed,allowed_times,null,null)
$$;

create function app_private.recruitment_activity_match(gid uuid,uid uuid,intent uuid,criteria jsonb,with_reservations boolean)
returns boolean language plpgsql stable set search_path='' as $$
declare stored app_private.intent_group_plans; config app_private.group_recruitment_settings; author uuid;
  roster uuid[]; offered jsonb:=criteria; group_search jsonb; own app_private.user_intents; configured text[];
  has_intent boolean:=intent is not null; empty_terms jsonb:='[]';
begin
  select * into stored from app_private.intent_group_plans where group_id=gid;
  select * into config from app_private.group_recruitment_settings where group_id=gid;
  select creator into author from public.groups where id=gid;
  if has_intent then
    select i.* into own from app_private.user_intents i join app_private.intent_policies p using(purpose,method)
    where i.id=intent and i.user_id=uid and i.status='active' and i.starts_at<=app_private.clock()
      and i.expires_at>app_private.clock() and i.method='offline' and p.enabled
      and app_private.intent_visible(author,i,'new');
    if not found then return false; end if;
    offered:=app_private.recruitment_offer(own);
  end if;
  configured:=coalesce(stored.activity_keys,config.activity_ids,'{}');
  if criteria is not null and (not (app_private.intent_keys(criteria->'activities') && configured)
    or (criteria->>'combination'='all' and not app_private.intent_keys(criteria->'activities')<@configured)) then
    return false;
  end if;
  roster:=case when with_reservations then app_private.intent_group_members(gid,uid)
    else app_private.recruitment_members(gid,uid) end;
  -- A generic group has no group activity or calendar requirement to advertise.
  if cardinality(configured)=0 then
    return not has_intent or (cardinality(roster) between own.min_people and own.max_people
      and own.schedule_condition<>'required' and own.frequency_condition<>'required');
  end if;
  if offered is null and not exists(select 1 from app_private.user_intents i
    where i.user_id=uid and i.method='offline' and i.starts_at<=app_private.clock() and app_private.intent_visible(author,i,'new')
      and app_private.intent_keys(app_private.intent_terms(i.id))&&configured) then
    -- Group discovery works without publishing a profile intent. Unknown times still fail required windows.
    select jsonb_build_object('activities',jsonb_agg(jsonb_build_object('id',k)), 'combination','any',
      'timezone','Asia/Seoul','availability','[]'::jsonb,'scheduleCondition','unknown','frequency','undecided',
      'frequencyCondition','unknown','method','offline') into offered from unnest(configured) k;
  end if;
  if stored.group_id is not null then
    return app_private.intent_group_plan_core(author,roster,stored.search,configured,null,uid,offered) is not null;
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',a.id) order by a.id),empty_terms) into group_search
    from app_private.intent_activities a where a.id=any(configured) and a.active;
  if jsonb_array_length(group_search)<>cardinality(configured) then return false; end if;
  group_search:=jsonb_build_object('activities',group_search,'combination','any','availability','[]'::jsonb,
    'timezone','Asia/Seoul','scheduleCondition','flexible','frequency',coalesce(config.frequency,'undecided'),
    'frequencyCondition',case when config.frequency in ('once','occasionally','weekly','several_weekly') then 'preferred' else 'flexible' end,
    'region',config.area);
  return app_private.intent_group_plan_core(author,roster,group_search,null,null,uid,offered) is not null;
end $$;

create function app_private.recruitment_state(gid uuid,uid uuid,intent uuid,criteria jsonb,
  approved boolean default false,with_reservations boolean default false) returns text
language plpgsql stable set search_path='' as $$
declare g public.groups; config app_private.group_recruitment_settings; routes text; members uuid[];
begin
  select * into g from public.groups where id=gid;
  select * into config from app_private.group_recruitment_settings where group_id=gid;
  if g.id is null or not app_private.active(uid) or not app_private.receptive(uid)
    or exists(select 1 from public.group_members m where m.group_id=gid and m.user_id=uid)
    or config.group_id is null then return 'unavailable'; end if;
  if exists(select 1 from public.group_members m where m.group_id=gid and m.left_at is null
    and (not app_private.active(m.user_id) or app_private.discovery_blocked(uid,m.user_id)
      or not app_private.ages_compatible(uid,m.user_id))) then return 'unavailable'; end if;
  if config.status<>'OPEN' or g.status in ('EXPIRED','DISBANDED')
    or (g.first_verified_at is null and g.deadline<=app_private.clock())
    or not coalesce(app_private.recruitment_manager(gid,g.creator),false)
    or not app_private.recruitment_opted_in(gid)
    or app_private.recruitment_slots(gid,case when approved then uid end)<=0 then return 'closed'; end if;
  if not approved and exists(select 1 from public.group_invitations i where i.group_id=gid and i.invitee=uid)
    then return 'unavailable'; end if;
  members:=case when with_reservations then app_private.intent_group_members(gid,uid)
    else app_private.recruitment_members(gid,uid) end;
  select case when bool_or(state in ('unavailable','too_far')) then 'unavailable'
    when bool_or(state='checking') then 'checking' else 'eligible' end into routes
    from app_private.recruitment_pair_states(members);
  if routes<>'eligible' then return routes; end if;
  if not app_private.recruitment_activity_match(gid,uid,intent,criteria,with_reservations) then return 'unavailable'; end if;
  return routes;
end $$;

create function app_private.recruitment_safe_text(value text) returns text
language sql immutable set search_path='' as $$
  select case when value ~* '(https?[:/]|www\.|@|[[:digit:]][[:digit:] .()+-]{6,}[[:digit:]]|카카오톡|오픈채팅|카톡|텔레그램|연락처|[가-힣]+(로|길)[[:space:]]*[0-9]+)'
    then null else nullif(trim(value),'') end
$$;

create function app_private.recruitment_card(uid uuid,gid uuid,criteria jsonb) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('id',g.id,'name',coalesce(app_private.recruitment_safe_text(g.name),'모임'),
    'description',coalesce(app_private.recruitment_safe_text(g.description),''),
    'activityIds',a.ids,'activityLabels',a.labels,'activityTitle',app_private.recruitment_safe_text(plan.label),
    'area',r.area,'frequency',coalesce(r.frequency,plan.search->>'frequency'),
    'memberCount',summary.members,'slots',app_private.recruitment_slots(gid),
    'hasMet',g.first_verified_at is not null,'meetingCount',summary.meetings,
    'ageRange',case when summary.members>=3 and summary.youngest=summary.oldest then summary.youngest::text||'대' end,
    'status',r.status,'reasons',array_remove(array[
      case when criteria is not null and app_private.intent_keys(criteria->'activities')&&a.ids
        then '찾는 활동을 함께할 수 있어요.' end,
      case when criteria->>'scheduleCondition'='required' then '필수 시간 조건이 맞아요.' end,
      case when exists(select 1 from public.group_members m join public.user_interests i on i.user_id=m.user_id
        join public.user_interests own on (own.interest_id,own.user_id)=(i.interest_id,uid)
        where m.group_id=gid and m.left_at is null) then '공통 관심사가 있어요.' end,
      '추가 멤버를 모집하고 있어요.'],null))
  from public.groups g join app_private.group_recruitment_settings r on r.group_id=g.id
  left join app_private.intent_group_plans plan on plan.group_id=g.id
  cross join lateral (
    select coalesce(array_agg(c.id order by c.id),'{}') ids,
      coalesce(array_agg(c.label order by c.id),'{}') labels
    from app_private.intent_activities c where c.id=any(coalesce(plan.activity_keys,r.activity_ids)) and c.active
  ) a
  cross join lateral (
    select count(*) members, min(app_private.age(m.user_id)/10*10) youngest,
      max(app_private.age(m.user_id)/10*10) oldest,
      (select count(*) from public.meetings mt where mt.group_id=gid and mt.verified_at is not null) meetings
    from public.group_members m where m.group_id=gid and m.left_at is null
  ) summary
  where g.id=gid
$$;

create function app_private.recruitment_application_status(a app_private.group_join_applications) returns text
language sql stable set search_path='' as $$
  select case
    when a.state<>'PENDING' then a.state
    when a.approved_at is not null and i.status='ACCEPTED' then 'JOINED'
    when a.approved_at is not null and i.status is distinct from 'PENDING' then 'INVALIDATED'
    when a.expires_at<=app_private.clock() then 'EXPIRED'
    when app_private.recruitment_state(a.group_id,a.applicant_id,a.intent_id,a.criteria,a.approved_at is not null)='unavailable'
      or (select r.status from app_private.group_recruitment_settings r where r.group_id=a.group_id)='CLOSED'
      or not exists(select 1 from public.groups g where g.id=a.group_id and g.status not in ('EXPIRED','DISBANDED')
        and (g.deadline is null or g.deadline>app_private.clock() or g.first_verified_at is not null)
        and app_private.recruitment_manager(g.id,g.creator))
      then 'INVALIDATED'
    when a.approved_at is not null then 'APPROVED'
    else 'PENDING' end
  from (select 1) singleton left join public.group_invitations i on a.approved_at is not null
    and (i.group_id,i.invitee)=(a.group_id,a.applicant_id)
$$;

create function app_private.recruitment_application(a app_private.group_join_applications,viewer uuid,review boolean)
returns jsonb language sql stable set search_path='' as $$
  select jsonb_build_object('id',a.id,'groupId',a.group_id,
    'groupName',coalesce(app_private.recruitment_safe_text(g.name),'모임'),
    'status',s.status,'createdAt',a.created_at,'expiresAt',a.expires_at,
    'inviteId',case when s.status in ('APPROVED','JOINED') then a.group_id end,
    'qualification',case when review and s.status in ('PENDING','APPROVED') then
      case app_private.recruitment_state(a.group_id,a.applicant_id,a.intent_id,a.criteria,a.approved_at is not null)
        when 'closed' then 'unavailable' else app_private.recruitment_state(a.group_id,a.applicant_id,a.intent_id,a.criteria,a.approved_at is not null) end end,
    'message',case when not review or s.profile_allowed then a.message end,
    'applicant',case when s.profile_allowed then app_private.profile_card(viewer,a.applicant_id) end,
    'lifestyle',case when s.profile_allowed then app_private.lifestyle_public(viewer,a.applicant_id) else '[]'::jsonb end,
    'trust',case when s.profile_allowed then app_private.verified_trust(a.applicant_id) end,
    'wishlist',case when s.profile_allowed then (select coalesce(jsonb_agg(to_jsonb(w)),'[]'::jsonb) from (
      select activity.id,activity.title from app_private.activity_saves saved join app_private.activities activity
        on activity.id=saved.activity_id
      where saved.user_id=a.applicant_id and saved.public_interest and activity.status='PUBLISHED'
      order by activity.id limit 8) w) else '[]'::jsonb end,
    'intents',case when s.profile_allowed then (select coalesce(jsonb_agg(to_jsonb(i)),'[]'::jsonb) from (
      select intent.id,app_private.recruitment_safe_text(intent.title) title,
        app_private.intent_terms(intent.id) activities from app_private.user_intents intent
      where intent.user_id=a.applicant_id and app_private.intent_visible(viewer,intent,'new')
        and (intent.id=a.intent_id or app_private.intent_keys(app_private.intent_terms(intent.id))&&
          coalesce(plan.activity_keys,r.activity_ids))
      order by intent.updated_at desc limit 4) i where i.title is not null) else '[]'::jsonb end)
  from public.groups g join app_private.group_recruitment_settings r on r.group_id=g.id
  left join app_private.intent_group_plans plan on plan.group_id=g.id
  cross join lateral (select app_private.recruitment_application_status(a) status,
    review and app_private.recruitment_manager(a.group_id,viewer) and public.can_read_profile(a.applicant_id)
      and not exists(select 1 from public.group_members m where m.group_id=a.group_id and m.left_at is null
        and app_private.discovery_blocked(m.user_id,a.applicant_id)) profile_allowed) s
  where g.id=a.group_id
$$;
-- Authorize only unfinished routes for an eligible applicant and opted-in roster.
alter function app_private.group_route_authorized(app_private.group_route_requests) rename to group_route_authorized_v61;
create function app_private.group_route_authorized(q app_private.group_route_requests) returns boolean
language sql stable set search_path='' as $$
  select app_private.group_route_authorized_v61(q) or (
    q.expires_at>now() and app_private.active(q.owner_id) and app_private.receptive(q.owner_id)
    and exists(select 1 from app_private.group_recruitment_settings r join public.groups g on g.id=r.group_id
      where r.group_id=q.group_id and r.status='OPEN'
        and g.status not in ('EXPIRED','DISBANDED')
        and (g.deadline is null or g.deadline>app_private.clock() or g.first_verified_at is not null)
        and app_private.recruitment_manager(g.id,g.creator)
        and app_private.recruitment_opted_in(g.id)
        and not app_private.member(q.owner_id,g.id)
        and app_private.recruitment_slots(g.id,q.owner_id)>0
        and (q.from_id=q.owner_id or app_private.member(q.from_id,g.id))
        and (q.to_id=q.owner_id or app_private.member(q.to_id,g.id))
        and not exists(select 1 from public.group_members m where m.group_id=g.id and m.left_at is null
          and (app_private.discovery_blocked(q.owner_id,m.user_id) or not app_private.ages_compatible(q.owner_id,m.user_id)))))
$$;

create function app_private.recruitment_refresh(gid uuid,applicant uuid,intent uuid,criteria jsonb,approved boolean) returns text
language plpgsql set search_path='' as $$
declare current_state text; members uuid[];
begin
  current_state:=app_private.recruitment_state(gid,applicant,intent,criteria,approved);
  if current_state<>'checking' then return current_state; end if;
  members:=app_private.recruitment_members(gid,applicant);
  if app_private.mock() then
    with pairs as (
      select a,b from app_private.recruitment_pair_states(members) where state='checking'
    ), directions as (
      select a,b from pairs union all select b,a from pairs
    )
    insert into public.transit_time_cache as c(from_id,to_id,from_revision,to_revision,minutes,expires_at,provider)
    select x.user_id,y.user_id,x.revision,y.revision,
      least(135,12+round(extensions.st_distance(x.point,y.point)/440)::int+mod(get_byte(uuid_send(y.user_id),15)::int,12)),
      app_private.clock()+interval '365 days','mock'
    from directions d join public.user_locations x on x.user_id=d.a join public.user_locations y on y.user_id=d.b
    on conflict(from_id,to_id) do update set from_revision=excluded.from_revision,to_revision=excluded.to_revision,
      minutes=excluded.minutes,expires_at=excluded.expires_at,provider='mock',route_status='OK',checked_at=now()
    where (c.from_revision,c.to_revision,c.provider) is distinct from (excluded.from_revision,excluded.to_revision,excluded.provider)
      or c.expires_at<=app_private.clock();
    return app_private.recruitment_state(gid,applicant,intent,criteria,approved);
  end if;
  delete from app_private.group_route_requests where owner_id=applicant and expires_at<=now();
  if (select count(*) from (
    select from_id,to_id from app_private.group_route_requests where owner_id=applicant
    union select a,b from app_private.recruitment_pair_states(members) where state='checking'
  ) active_requests)>30 then return 'checking'; end if;
  insert into app_private.group_route_requests(owner_id,from_id,to_id,group_id,expires_at)
    select applicant,a,b,gid,now()+interval '30 minutes' from app_private.recruitment_pair_states(members) where state='checking'
    on conflict(owner_id,from_id,to_id) do update set group_id=excluded.group_id,expires_at=excluded.expires_at
      where app_private.group_route_requests.group_id is distinct from excluded.group_id;
  return 'checking';
end $$;

create function app_private.recruitment_page(uid uuid,criteria jsonb,activity text,page_offset integer,page_size integer)
returns jsonb language plpgsql set search_path='' as $$
declare answer jsonb; window_size int:=page_size; waiting uuid[];
begin
  if not app_private.receptive(uid) then
    return jsonb_build_object('groups','[]'::jsonb,'checking',false,'nextCursor',null);
  end if;
  if page_offset=0 then
    insert into public.audit_logs(actor,event,created_at) values(uid,'recruitment_discovery',app_private.clock()) on conflict do nothing;
    if not exists(select 1 from public.group_invitations i where i.invitee=uid and i.status='PENDING') then
      insert into public.audit_logs(actor,event,created_at)
        values(uid,'recruitment_discovery_without_invites',app_private.clock()) on conflict do nothing;
    end if;
  end if;
  with candidates as materialized (
    select r.group_id gid,r.updated_at,
      case when criteria is not null then cardinality(array(
        select unnest(app_private.intent_keys(criteria->'activities')) intersect select unnest(coalesce(p.activity_keys,r.activity_ids))))
        else 0 end common_activity,
      hashtextextended(r.group_id::text||uid::text,(app_private.clock() at time zone 'UTC')::date-'2000-01-01'::date) rotation
    from app_private.group_recruitment_settings r join public.groups g on g.id=r.group_id
    left join app_private.intent_group_plans p on p.group_id=r.group_id
    where r.status='OPEN' and (activity is null or activity=any(coalesce(p.activity_keys,r.activity_ids)))
      and (criteria is null or app_private.intent_keys(criteria->'activities')&&coalesce(p.activity_keys,r.activity_ids))
      and g.status not in ('EXPIRED','DISBANDED')
      and (g.deadline is null or g.deadline>app_private.clock() or g.first_verified_at is not null)
    order by common_activity desc,rotation,gid offset page_offset limit window_size+1
  ), qualified as materialized (
    select c.*,app_private.recruitment_state(gid,uid,null,criteria) state
    from candidates c order by common_activity desc,rotation,gid limit window_size
  ), page as (
    select q.gid,q.rotation,q.common_activity,q.updated_at,
      8*q.common_activity + 2*app_private.recruitment_slots(q.gid)
      + case when q.updated_at>app_private.clock()-interval '7 days' then 1 else 0 end
      + coalesce((select (180-avg(app_private.minutes(uid,m.user_id)))/90.0
        from public.group_members m where m.group_id=q.gid and m.left_at is null),0)
      + coalesce((select (180-max(app_private.minutes(uid,m.user_id)))/180.0
        from public.group_members m where m.group_id=q.gid and m.left_at is null),0)
      + least(3,(select count(distinct own.interest_id) from public.group_members m
        join public.user_interests theirs on theirs.user_id=m.user_id
        join public.user_interests own on (own.interest_id,own.user_id)=(theirs.interest_id,uid)
        where m.group_id=q.gid and m.left_at is null))
      + case when criteria->>'frequency'=coalesce(r.frequency,p.search->>'frequency') then 2 else 0 end as score
    from qualified q join app_private.group_recruitment_settings r on r.group_id=q.gid
    left join app_private.intent_group_plans p on p.group_id=q.gid
    where q.state='eligible'
  )
  select jsonb_build_object('groups',coalesce((select jsonb_agg(app_private.recruitment_card(uid,gid,criteria)
      order by score desc,rotation,gid) from page),'[]'::jsonb),
      'checking',exists(select 1 from qualified where state='checking'),
      'nextCursor',case when (select count(*) from candidates)>window_size and page_offset+window_size<=480
        then (page_offset+window_size)::text end),
    array(select gid from qualified where state='checking' order by rotation,gid limit 2)
  into answer,waiting;
  if cardinality(waiting)>0 then
    perform pg_advisory_xact_lock(hashtextextended(uid::text,21521));
    perform app_private.recruitment_refresh(gid,uid,null,criteria,false) from unnest(waiting) gid;
  end if;
  return answer;
end $$;

create function app_private.recruitment_notice(a app_private.group_join_applications,status text) returns void
language plpgsql set search_path='' as $$
declare author uuid;
begin
  select creator into author from public.groups where id=a.group_id;
  if status in ('PENDING','WITHDRAWN') and app_private.recruitment_manager(a.group_id,author)
    and not app_private.discovery_blocked(author,a.applicant_id) then
    perform app_private.notice(author,case when status='PENDING' then '새 모임 참여 신청' else '모임 참여 신청 철회' end,
      case when status='PENDING' then '새 참여 신청을 확인해 보세요.' else '참여 신청이 철회되었어요.' end,
      '/group-recruitment-settings/'||a.group_id);
  elsif status in ('APPROVED','DECLINED','EXPIRED','INVALIDATED') then
    perform app_private.notice(a.applicant_id,
      case status when 'APPROVED' then '모임 참여 신청 승인' when 'DECLINED' then '모임 참여 신청 안내'
        when 'EXPIRED' then '모임 참여 신청 만료' else '모임 참여 신청 종료' end,
      case status when 'APPROVED' then '받은 초대를 확인하고 참여할 수 있어요.' when 'DECLINED' then '다른 모임도 둘러볼 수 있어요.'
        when 'EXPIRED' then '검토 기간이 끝났어요.' else '현재 이 신청을 진행할 수 없어요.' end,
      '/group-applications');
  end if;
end $$;

create function app_private.recruitment_resolve(a app_private.group_join_applications,new_state text) returns void
language plpgsql set search_path='' as $$
begin
  update app_private.group_join_applications set state=new_state,resolved_at=app_private.clock()
    where id=a.id and state='PENDING';
  if found then
    if a.approved_at is not null then
      update public.group_invitations set status='DECLINED' where (group_id,invitee)=(a.group_id,a.applicant_id) and status='PENDING';
    end if;
    perform app_private.recruitment_notice(a,new_state);
  end if;
end $$;

create function app_private.recruitment_invalidate_deleted_intent() returns trigger
language plpgsql set search_path='' as $$
declare a app_private.group_join_applications;
begin
  for a in select * from app_private.group_join_applications r where r.intent_id=old.id
    and r.state='PENDING' and r.resolved_at is null
  loop
    perform app_private.recruitment_resolve(a,'INVALIDATED');
  end loop;
  return old;
end $$;

create trigger recruitment_invalidate_deleted_intent before delete on app_private.user_intents
  for each row execute function app_private.recruitment_invalidate_deleted_intent();

create function app_private.recruitment_maintenance(gid uuid default null,uid uuid default null) returns void
language plpgsql set search_path='' as $$
declare a app_private.group_join_applications; state text;
begin
  for a in select * from app_private.group_join_applications r
    where r.state='PENDING' and r.resolved_at is null and (gid is null or r.group_id=gid)
      and (uid is null or r.applicant_id=uid)
      and (gid is not null or uid is not null or r.expires_at<=app_private.clock() or r.approved_at is not null
        or not exists(select 1 from public.groups g where g.id=r.group_id and g.status not in ('EXPIRED','DISBANDED')
          and app_private.recruitment_manager(g.id,g.creator)))
    order by r.expires_at limit 200
  loop
    state:=app_private.recruitment_application_status(a);
    if state in ('EXPIRED','INVALIDATED') then perform app_private.recruitment_resolve(a,state);
    elsif state='JOINED' then update app_private.group_join_applications set resolved_at=app_private.clock() where id=a.id;
    end if;
  end loop;
end $$;

create function app_private.recruitment_maintenance_job() returns void
language plpgsql set search_path='' as $$
begin
  perform app_private.lock_state();
  perform app_private.recruitment_maintenance();
end $$;
select cron.schedule('dongne-recruitment-maintenance','*/5 * * * *','select app_private.recruitment_maintenance_job()');

-- app_command has already acquired the shared gate and group lock before this path.
alter function app_private.groups_action(uuid,text,jsonb) rename to groups_action_v62;
create function app_private.groups_action(uid uuid,action text,body jsonb) returns jsonb
language plpgsql set search_path='' as $$
declare gid uuid; a app_private.group_join_applications; outcome jsonb; state text;
begin
  if action in ('accept_invite','decline_invite') then
    gid:=(body->>'groupId')::uuid;
    select * into a from app_private.group_join_applications r where r.group_id=gid and r.applicant_id=uid
      and r.approved_at is not null order by r.approved_at desc limit 1;
    if found then
      state:=app_private.recruitment_application_status(a);
      if action='accept_invite' and state='JOINED' then return jsonb_build_object('id',gid); end if;
      if state<>'APPROVED' then raise exception '이 초대로는 지금 참여할 수 없어요. 신청 상태를 확인해 주세요.'; end if;
      if action='decline_invite' then
        perform app_private.recruitment_resolve(a,'WITHDRAWN');
        return jsonb_build_object('id',gid);
      end if;
      state:=app_private.recruitment_state(gid,uid,a.intent_id,a.criteria,true,true);
      if state='checking' then raise exception '이동 시간을 확인하고 있어요. 초대에서 다시 확인해 주세요.'; end if;
      if state<>'eligible' then raise exception '모임 참여 조건이 달라졌어요. 신청 상태를 확인해 주세요.'; end if;
      outcome:=app_private.groups_action_v61(uid,action,body);
      update app_private.group_join_applications set resolved_at=app_private.clock() where id=a.id;
      perform app_private.event(uid,'recruitment_joined',a.id);
      return outcome;
    end if;
  end if;
  return app_private.groups_action_v62(uid,action,body);
end $$;

create function public.group_recruitment(action text,body jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); gid uuid; aid uuid; iid uuid; expected text[]; ids text[]; a app_private.group_join_applications;
  config app_private.group_recruitment_settings; application jsonb; criteria jsonb; state text; next_status text; msg text;
  area text; frequency text; allowed boolean; activity text; page_offset int; page_size int; t timestamptz;
begin
  if uid is null or not app_private.active(uid) then raise exception '가입 및 인증을 완료해 주세요.'; end if;
  expected:=case action
    when 'list' then array['activityId','criteria','cursor','limit']
    when 'detail' then array['groupId','criteria']
    when 'mine' then '{}'::text[]
    when 'manage' then array['groupId']
    when 'consent' then array['groupId','agreed']
    when 'settings' then array['groupId','status','activityIds','area','frequency']
    when 'apply' then array['groupId','intentId','criteria','message']
    when 'withdraw' then array['applicationId']
    when 'review' then array['applicationId','decision']
    when 'refresh' then array['groupId','criteria','applicationId'] end;
  if expected is null or jsonb_typeof(body) is distinct from 'object' or length(body::text)>8500
    or body-expected<>'{}' then raise exception '모집 요청을 확인해 주세요.'; end if;
  if (body->'criteria') is not null and body->'criteria'<>'null' then
    criteria:=app_private.intent_search_input(body->'criteria');
  end if;
  gid:=(body->>'groupId')::uuid;
  aid:=(body->>'applicationId')::uuid;
  iid:=(body->>'intentId')::uuid;
  if action in ('detail','manage','consent','settings','apply','refresh') and gid is null
    or action in ('withdraw','review') and aid is null then raise exception '모임과 신청을 확인해 주세요.'; end if;

  if action in ('list','detail','mine','manage') then
    perform pg_advisory_xact_lock_shared(21437,1);
    perform app_private.limit_action(uid,'recruitment_read',90);
  else
    -- Same gate as direct group invitations. No reservation or membership can change during validation.
    perform app_private.lock_state();
    perform app_private.limit_action(uid,'recruitment_'||action,case action when 'apply' then 5 when 'review' then 12 else 24 end);
    if not app_private.active(uid) then raise exception '가입 및 인증을 완료해 주세요.'; end if;
  end if;
  t:=app_private.clock();

  if action='list' then
    page_offset:=coalesce((body->>'cursor')::int,0);
    page_size:=coalesce((body->>'limit')::int,12);
    activity:=body->>'activityId';
    if page_offset not between 0 and 480 or page_size not between 1 and 20
      or (body?'cursor' and jsonb_typeof(body->'cursor') not in ('null','string'))
      or (body?'limit' and jsonb_typeof(body->'limit')<>'number')
      or (activity is not null and not exists(select 1 from app_private.intent_activities c where c.id=activity and c.active))
      then raise exception '모집 검색 조건을 확인해 주세요.'; end if;
    return app_private.recruitment_page(uid,criteria,activity,page_offset,page_size);
  elsif action='mine' then
    return (select coalesce(jsonb_agg(app_private.recruitment_application(r,uid,false) order by r.created_at desc,r.id),'[]')
      from (select * from app_private.group_join_applications where applicant_id=uid order by created_at desc,id limit 40) r);
  elsif action='detail' then
    select * into a from app_private.group_join_applications r where r.group_id=gid and r.applicant_id=uid
      order by r.created_at desc,r.id limit 1;
    state:=app_private.recruitment_application_status(a);
    if state in ('PENDING','APPROVED') then
      state:=app_private.recruitment_state(gid,uid,a.intent_id,coalesce(a.criteria,criteria),state='APPROVED');
    else
      state:=app_private.recruitment_state(gid,uid,null,criteria);
    end if;
    if a.id is not null then application:=app_private.recruitment_application(a,uid,false); end if;
    if state='eligible' and a.approved_at is null then
      insert into public.audit_logs(actor,event,entity,created_at) values(uid,'recruitment_detail',gid,t) on conflict do nothing;
    end if;
    return jsonb_build_object('group',case when state='eligible' then app_private.recruitment_card(uid,gid,criteria) end,
      'state',case when state='closed' and a.id is null then 'unavailable' else state end,'application',application);
  elsif action='manage' then
    if not app_private.member(uid,gid) then raise exception '모임 구성원만 이용할 수 있어요.'; end if;
    select * into config from app_private.group_recruitment_settings where group_id=gid;
    allowed:=app_private.recruitment_manager(gid,uid);
    return jsonb_build_object('canManage',allowed,
      'consent',exists(select 1 from app_private.group_recruitment_consent c join public.group_members m
        using(group_id,user_id,joined_at) where c.group_id=gid and c.user_id=uid and m.left_at is null),
      'consentCount',(select count(*) from app_private.group_recruitment_consent c join public.group_members m
        using(group_id,user_id,joined_at) where c.group_id=gid and m.left_at is null and app_private.active(m.user_id)),
      'memberCount',app_private.member_count(gid),'status',coalesce(config.status,'CLOSED'),
      'activityIds',coalesce(config.activity_ids,'{}'),'area',config.area,'frequency',config.frequency,
      'applications',case when allowed then (select coalesce(jsonb_agg(app_private.recruitment_application(r,uid,true)
        order by r.created_at desc,r.id),'[]')
        from (select * from app_private.group_join_applications where group_id=gid
          order by created_at desc,id limit 40) r) else '[]'::jsonb end);
  elsif action='consent' then
    if not app_private.member(uid,gid) or jsonb_typeof(body->'agreed') is distinct from 'boolean'
      then raise exception '구성원과 공개 동의 설정을 확인해 주세요.'; end if;
    if (body->>'agreed')::boolean then
      insert into app_private.group_recruitment_consent(group_id,user_id,joined_at)
        select group_id,user_id,joined_at from public.group_members where group_id=gid and user_id=uid and left_at is null
      on conflict(group_id,user_id) do update set joined_at=excluded.joined_at;
    else
      delete from app_private.group_recruitment_consent where group_id=gid and user_id=uid;
      update app_private.group_recruitment_settings set status='PAUSED',updated_at=t where group_id=gid and status='OPEN';
    end if;
    return jsonb_build_object('id',gid);
  elsif action='settings' then
    if not app_private.recruitment_manager(gid,uid) then raise exception '모집 설정을 변경할 수 없어요.'; end if;
    select * into config from app_private.group_recruitment_settings where group_id=gid;
    next_status:=body->>'status';
    area:=case when body?'area' then nullif(btrim(body->>'area'),'') else config.area end;
    frequency:=case when body?'frequency' then body->>'frequency' else config.frequency end;
    if next_status is null or next_status not in ('OPEN','PAUSED','CLOSED')
      or (area is not null and (length(area)>30 or area!~'^[가-힣]{2,12}([ ][가-힣]{2,12}){0,2}$'
        or area!~'(구|시|군|도|생활권)$'))
      or (frequency is not null and frequency not in ('once','occasionally','weekly','several_weekly','undecided'))
      or (body?'activityIds' and jsonb_typeof(body->'activityIds') is distinct from 'array')
      then raise exception '모집 설정을 확인해 주세요.'; end if;
    if body?'activityIds' then
      if jsonb_array_length(body->'activityIds')>5 or exists(select 1 from jsonb_array_elements(body->'activityIds') v
        where jsonb_typeof(v)<>'string' or not exists(select 1 from app_private.intent_activities c
          where c.id=v#>>'{}' and c.active)) then raise exception '모집 활동을 확인해 주세요.'; end if;
      select array(select distinct value from jsonb_array_elements_text(body->'activityIds') order by value) into ids;
    else
      ids:=coalesce(config.activity_ids,'{}');
    end if;
    if next_status='OPEN' and (not app_private.recruitment_opted_in(gid)
      or not exists(select 1 from public.groups g where g.id=gid and g.status not in ('EXPIRED','DISBANDED')
        and (g.deadline is null or g.deadline>t or g.first_verified_at is not null)))
      then raise exception '활동 중인 모든 구성원이 공개에 동의하면 모집을 시작할 수 있어요.'; end if;
    insert into app_private.group_recruitment_settings(group_id,status,activity_ids,area,frequency,updated_at)
      values(gid,next_status,ids,area,frequency,t)
    on conflict(group_id) do update set status=excluded.status,activity_ids=excluded.activity_ids,
      area=excluded.area,frequency=excluded.frequency,updated_at=excluded.updated_at
    where (group_recruitment_settings.status,group_recruitment_settings.activity_ids,group_recruitment_settings.area,
      group_recruitment_settings.frequency) is distinct from (excluded.status,excluded.activity_ids,excluded.area,excluded.frequency);
    if next_status='CLOSED' then
      -- This group can have more pending applications than one maintenance batch.
      for a in select r.* from app_private.group_join_applications r where r.group_id=gid and r.state='PENDING'
        and r.resolved_at is null order by r.id
      loop
        state:=app_private.recruitment_application_status(a);
        if state<>'JOINED' then perform app_private.recruitment_resolve(a,case when state='EXPIRED' then state else 'INVALIDATED' end); end if;
      end loop;
    end if;
    return jsonb_build_object('id',gid);
  elsif action='refresh' then
    if aid is not null then
      select * into a from app_private.group_join_applications r where r.id=aid and r.group_id=gid;
      if a.id is null or not app_private.recruitment_manager(gid,uid) or
        app_private.recruitment_application_status(a) not in ('PENDING','APPROVED')
        then return jsonb_build_object('state','unavailable'); end if;
    else
      select * into a from app_private.group_join_applications r where r.group_id=gid and r.applicant_id=uid
        and r.state='PENDING' and r.resolved_at is null order by r.created_at desc,r.id limit 1;
    end if;
    state:=app_private.recruitment_refresh(gid,coalesce(a.applicant_id,uid),a.intent_id,coalesce(a.criteria,criteria),a.approved_at is not null);
    return jsonb_build_object('state',state);
  elsif action='apply' then
    if body?'message' and jsonb_typeof(body->'message') not in ('string','null')
      then raise exception '참여 이유를 확인해 주세요.'; end if;
    msg:=nullif(trim(body->>'message'),'');
    if msg is not null and (length(msg)>120 or app_private.recruitment_safe_text(msg) is null)
      then raise exception '연락처나 자세한 주소 없이 120자 이내로 작성해 주세요.'; end if;
    perform app_private.recruitment_maintenance(null,uid);
    select * into a from app_private.group_join_applications r where r.group_id=gid and r.applicant_id=uid
      and r.state='PENDING' and r.resolved_at is null;
    if found then return app_private.recruitment_application(a,uid,false); end if;
    if (select count(*) from app_private.group_join_applications r where r.applicant_id=uid
      and r.state='PENDING' and r.resolved_at is null)>=3 then raise exception '검토 중인 신청은 최대 3건까지 가능해요.'; end if;
    if exists(select 1 from app_private.group_join_applications r where r.group_id=gid and r.applicant_id=uid
      and ((r.state='DECLINED' and r.resolved_at>t-interval '7 days') or r.created_at>t-interval '24 hours'))
      then raise exception '같은 모임에 다시 신청하려면 조금 더 기다려 주세요.'; end if;
    state:=app_private.recruitment_state(gid,uid,iid,criteria);
    if state='checking' then raise exception '이동 시간을 확인 중이에요. 확인이 끝난 뒤 다시 신청해 주세요.'; end if;
    if state<>'eligible' then raise exception '지금은 이 모임에 신청할 수 없어요.'; end if;
    insert into app_private.group_join_applications(group_id,applicant_id,intent_id,criteria,message,created_at,expires_at)
      values(gid,uid,iid,criteria,msg,t,t+interval '72 hours') returning * into a;
    perform app_private.recruitment_notice(a,'PENDING');
    perform app_private.event(uid,'recruitment_applied',a.id);
    return app_private.recruitment_application(a,uid,false);
  end if;

  select * into a from app_private.group_join_applications r where r.id=aid;
  if action='withdraw' then
    if a.id is null or a.applicant_id<>uid then raise exception '신청을 찾을 수 없어요.'; end if;
    if app_private.recruitment_application_status(a) in ('PENDING','APPROVED') then
      perform app_private.recruitment_resolve(a,'WITHDRAWN');
    end if;
  else
    if a.id is null or not app_private.recruitment_manager(a.group_id,uid) then raise exception '신청을 찾을 수 없어요.'; end if;
    if body->>'decision' is null or body->>'decision' not in ('approve','decline')
      then raise exception '신청에 대한 답변을 확인해 주세요.'; end if;
    state:=app_private.recruitment_application_status(a);
    if state in ('INVALIDATED','EXPIRED') and a.state='PENDING' then
      perform app_private.recruitment_resolve(a,state);
    elsif state='PENDING' and body->>'decision'='decline' then
      perform app_private.recruitment_resolve(a,'DECLINED');
      perform app_private.event(uid,'recruitment_declined',a.id);
    elsif state='PENDING' then
      state:=app_private.recruitment_state(a.group_id,a.applicant_id,a.intent_id,a.criteria,false,true);
      if state='checking' then raise exception '이동 시간을 확인 중이에요. 잠시 후 다시 확인해 주세요.'; end if;
      if state<>'eligible' then raise exception '현재 모임 참여 조건을 충족하지 않아요.'; end if;
      perform app_private.groups_action_v61(uid,'invite',jsonb_build_object('groupId',a.group_id,'userId',a.applicant_id));
      update app_private.group_join_applications set approved_at=t,expires_at=t+interval '72 hours' where id=a.id returning * into a;
      perform app_private.recruitment_notice(a,'APPROVED');
      perform app_private.event(uid,'recruitment_approved',a.id);
    end if;
  end if;
  select * into a from app_private.group_join_applications r where r.id=aid;
  return app_private.recruitment_application(a,uid,action='review');
exception when invalid_text_representation or numeric_value_out_of_range then
  raise exception '모집 요청을 확인해 주세요.';
end $$;

revoke execute on all functions in schema app_private from public,anon,authenticated;
revoke all on function public.group_recruitment(text,jsonb) from public,anon,service_role;
grant execute on function public.group_recruitment(text,jsonb) to authenticated;
