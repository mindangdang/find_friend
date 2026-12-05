create table app_private.intent_group_plans (
  group_id uuid primary key references public.groups on delete cascade,
  search jsonb not null,
  activity_keys text[] not null check(cardinality(activity_keys) between 1 and 5),
  label text not null
);
alter table app_private.intent_group_plans enable row level security;
revoke all on app_private.intent_group_plans from public,anon,authenticated;

-- Related results are discovery suggestions. A group must share a concrete activity set.
-- Intersect members' explicit windows together, carrying the longest required duration.
create function app_private.intent_group_plan(creator uuid,members uuid[],search jsonb,fixed text[] default null,
  allowed_times tstzrange default null) returns jsonb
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
    where app_private.intent_visible(creator,i,'new')
      and o.keys<@offered.keys and (i.combination='any' or offered.keys<@o.keys)
      and (s.purpose_value is null or s.purpose_value=i.purpose)
      and (i.schedule_condition<>'required' or w.slot is not null)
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

create function app_private.intent_group_members(gid uuid,additional uuid default null) returns uuid[]
language sql stable set search_path='' as $$
  select array_agg(user_id order by user_id) from (
    select m.user_id from public.group_members m where m.group_id=gid and m.left_at is null
    union select i.invitee from public.group_invitations i where i.group_id=gid and i.status='PENDING'
    union select additional where additional is not null
  ) participants
$$;

alter function public.group_preflight(jsonb) set schema app_private;
alter function app_private.group_preflight(jsonb) rename to group_preflight_v61;
revoke all on function app_private.group_preflight_v61(jsonb) from public,anon,authenticated,service_role;

create function public.group_preflight(body jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); gid uuid:=(body->>'groupId')::uuid; members uuid[]; result jsonb; plan jsonb; search jsonb;
  stored app_private.intent_group_plans; creator uuid;
begin
  if length(body::text)>8500 then raise exception '그룹 초대 조건을 확인해 주세요.'; end if;
  result:=app_private.group_preflight_v61(body);
  if result->>'state'<>'ready' then return result; end if;
  select * into stored from app_private.intent_group_plans where group_id=gid;
  if stored is not null or (gid is null and body->'intent' is not null and body->'intent'<>'null') then
    select g.creator into creator from public.groups g where id=gid;
    search:=coalesce(stored.search,app_private.intent_search_input(body->'intent'));
    members:=app_private.group_plan_members(uid,gid,array(select value::uuid from jsonb_array_elements_text(body->'invitees')));
    plan:=app_private.intent_group_plan(coalesce(creator,uid),members,search,stored.activity_keys);
    if plan is null then return jsonb_build_object('state','intent_conflict'); end if;
    return result||jsonb_build_object('intentPlan',plan-'keys');
  end if;
  return result;
end $$;

alter function app_private.groups_action(uuid,text,jsonb) rename to groups_action_v61;
create function app_private.groups_action(uid uuid,action text,body jsonb) returns jsonb
language plpgsql set search_path='' as $$
declare gid uuid:=(body->>'groupId')::uuid; targets uuid[]; creator uuid; plan jsonb; search jsonb; response jsonb;
  stored app_private.intent_group_plans; members uuid[];
begin
  if action='create_group' and body->'intent' is not null and body->'intent'<>'null' then
    search:=app_private.intent_search_input(body->'intent');
    targets:=array(select value::uuid from jsonb_array_elements_text(body->'invitees'));
    members:=app_private.group_plan_members(uid,null,targets);
    plan:=app_private.intent_group_plan(uid,members,search);
    if plan is null then raise exception '모두 함께할 수 있는 활동이나 일정이 없어요. 친구나 조건을 다시 골라 주세요.'; end if;
    response:=app_private.groups_action_v61(uid,action,body);
    insert into app_private.intent_group_plans(group_id,search,activity_keys,label)
    values((response->>'id')::uuid,search||jsonb_build_object('purpose',plan->>'purpose'),
      array(select value from jsonb_array_elements_text(plan->'keys')),plan->>'label');
    return response;
  elsif action in ('invite','accept_invite') then
    if action='invite' and exists(select 1 from public.group_invitations i
      where i.group_id=gid and i.invitee=(body->>'userId')::uuid and i.status='PENDING'
        and i.sender=uid and app_private.member(uid,gid)) then
      return app_private.groups_action_v61(uid,action,body);
    end if;
    select * into stored from app_private.intent_group_plans where group_id=gid;
    if found and (case when action='invite' then app_private.member(uid,gid)
      else exists(select 1 from public.group_invitations i where i.group_id=gid and i.invitee=uid and i.status='PENDING') end) then
      select g.creator into creator from public.groups g where id=gid;
      members:=case when action='invite' then app_private.group_plan_members(uid,gid,array[(body->>'userId')::uuid])
        else app_private.intent_group_members(gid) end;
      if creator is null or not creator=any(members) then
        raise exception '활동 초대 조건을 확인할 수 없어요.'; end if;
      perform app_private.require_group_plan(members);
      plan:=app_private.intent_group_plan(creator,members,stored.search,stored.activity_keys);
      if plan is null then raise exception '초대 이후 함께할 활동이나 일정이 달라졌어요. 그룹 제안을 다시 확인해 주세요.'; end if;
    end if;
  end if;
  return app_private.groups_action_v61(uid,action,body);
end $$;

alter function app_private.group_card(uuid,uuid) rename to group_card_v61;
create function app_private.group_card(uid uuid,gid uuid) returns jsonb
language sql stable set search_path='' as $$
  select original||case when p.group_id is null then '{}'::jsonb else jsonb_build_object('intentTitle',p.label) end
  from (select app_private.group_card_v61(uid,gid) as original) d
  left join app_private.intent_group_plans p on p.group_id=gid
$$;

-- Publish only the agreed label to an invite recipient; private calendars remain server-side.
alter function public.app_query(text,jsonb) set schema app_private;
alter function app_private.app_query(text,jsonb) rename to app_query_intents;
revoke all on function app_private.app_query_intents(text,jsonb) from public,anon,authenticated,service_role;
create function public.app_query(action text,body jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare result jsonb:=app_private.app_query_intents(action,body);
begin
  if action='invites' and jsonb_typeof(result)='array' then
    select coalesce(jsonb_agg(value||case when p.group_id is null then '{}'::jsonb else jsonb_build_object('intentTitle',p.label) end
      order by ordinality),'[]') into result
    from jsonb_array_elements(result) with ordinality v left join app_private.intent_group_plans p on p.group_id=(value->>'id')::uuid;
  end if;
  return result;
end $$;

revoke execute on all functions in schema app_private from public,anon,authenticated;
revoke all on function public.app_query(text,jsonb),public.group_preflight(jsonb) from public,anon,service_role;
grant execute on function public.app_query(text,jsonb),public.group_preflight(jsonb) to authenticated;
