-- The preview is independent of authenticated discovery and never returns individual listings.
create table app_private.v7_market_campaigns (
  region text not null check(region in ('seoul-northwest','seoul-southwest','seoul-northeast','seoul-southeast')),
  activity text not null references app_private.intent_activities(id),
  slot text not null check(slot in ('weekday-evening','weekend')),
  enabled boolean not null default false,
  primary key(region,activity,slot)
);

create table app_private.v7_market_supply (
  group_id uuid primary key references public.groups on delete cascade,
  region text not null,
  activity text not null,
  slot text not null,
  foreign key(region,activity,slot) references app_private.v7_market_campaigns
);

create table app_private.v7_market_wait (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  region text not null,
  activity text not null,
  slot text not null,
  status text not null default 'WAITING' check(status in ('WAITING','READY','WITHDRAWN')),
  created_at timestamptz not null default now(),
  foreign key(region,activity,slot) references app_private.v7_market_campaigns,
  unique(user_id,region,activity,slot)
);
create index v7_market_wait_queue on app_private.v7_market_wait(created_at,id) where status='WAITING';

create table app_private.v7_market_experiment (
  singleton boolean primary key default true check(singleton),
  enabled boolean not null default false
);
insert into app_private.v7_market_experiment default values;

create table app_private.v7_market_assignments (
  user_id uuid primary key references auth.users on delete cascade,
  cohort text not null check(cohort in ('A','B','C')),
  assigned_at timestamptz not null default now()
);

create table app_private.v7_market_visits (
  day date not null,
  visitor_hash bytea not null,
  event text not null check(event in ('preview_viewed','preview_filtered')),
  primary key(day,visitor_hash,event)
);

alter table app_private.v7_market_campaigns enable row level security;
alter table app_private.v7_market_supply enable row level security;
alter table app_private.v7_market_wait enable row level security;
alter table app_private.v7_market_experiment enable row level security;
alter table app_private.v7_market_assignments enable row level security;
alter table app_private.v7_market_visits enable row level security;
revoke all on app_private.v7_market_campaigns, app_private.v7_market_supply, app_private.v7_market_wait,
  app_private.v7_market_experiment, app_private.v7_market_assignments, app_private.v7_market_visits
  from public,anon,authenticated;

-- Only use the published recruitment area, never a member's profile or precise location.
create function app_private.v7_market_region(area text) returns text
language sql immutable set search_path='' as $$
  select case case when area in ('서울 서북 생활권','서울 서남 생활권','서울 동북 생활권','서울 동남 생활권')
      then area else app_private.public_life_zone(area) end
    when '서울 서북 생활권' then 'seoul-northwest' when '서울 서남 생활권' then 'seoul-southwest'
    when '서울 동북 생활권' then 'seoul-northeast' when '서울 동남 생활권' then 'seoul-southeast'
  end
$$;

-- With multiple mapped groups for one host, count only one fixed cell across the entire preview.
create function app_private.v7_market_open_supply() returns table(
  group_id uuid, host uuid, region text, activity text, slot text
)
language sql stable set search_path='' as $$
  select distinct on (g.creator) g.id,g.creator,s.region,s.activity,s.slot
  from app_private.v7_market_supply s
  join app_private.v7_market_campaigns c using(region,activity,slot)
  join app_private.intent_activities a on a.id=s.activity and a.active
  join public.groups g on g.id=s.group_id
  join app_private.group_recruitment_settings r on r.group_id=g.id
  where c.enabled and r.status='OPEN' and s.activity=any(r.activity_ids)
    and s.region=app_private.v7_market_region(r.area)
    and g.status not in ('EXPIRED','DISBANDED')
    and (g.deadline is null or g.deadline>app_private.clock() or g.first_verified_at is not null)
    and app_private.recruitment_manager(g.id,g.creator) and app_private.recruitment_opted_in(g.id)
    and app_private.recruitment_slots(g.id)>0
  order by g.creator,g.id
$$;

create function app_private.v7_market_can_review(w app_private.v7_market_wait) returns boolean
language sql stable set search_path='' as $$
  select exists (
    select 1 from app_private.v7_market_open_supply() s
    where (s.region,s.activity,s.slot)=(w.region,w.activity,w.slot)
      and app_private.recruitment_state(s.group_id,w.user_id,null,null)='eligible'
  )
$$;

create function public.v7_market(action text, body jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  uid uuid := auth.uid();
  region_key text := body->>'region'; activity_key text := body->>'activity'; slot_key text := body->>'slot';
  event_key text := body->>'event'; cohort_key text; today date := (now() at time zone 'Asia/Seoul')::date;
  w app_private.v7_market_wait;
  experiments boolean := (select enabled from app_private.v7_market_experiment);
begin
  if body is null or jsonb_typeof(body)<>'object' or length(body::text)>500 then
    raise exception '요청을 확인해 주세요.';
  end if;

  if action='catalog' then
    -- No filter input, totals, per-listing detail, counts below five, or overlapping rollups.
    return jsonb_build_object(
      'campaigns',coalesce((select jsonb_agg(jsonb_build_object('region',c.region,'activity',c.activity,'slot',c.slot,'label',a.label)
        order by c.region,c.activity,c.slot) from app_private.v7_market_campaigns c
        join app_private.intent_activities a on a.id=c.activity where c.enabled and a.active),'[]'::jsonb),
      'cells',coalesce((select jsonb_agg(jsonb_build_object('region',s.region,'activity',s.activity,'slot',s.slot,
        'band',case when s.total<10 then '5–9' when s.total<20 then '10–19' else '20+' end)
        order by s.region,s.activity,s.slot) from (
        select region,activity,slot,count(*) total from app_private.v7_market_open_supply()
        group by region,activity,slot having count(*)>=5
      ) s),'[]'::jsonb));
  end if;

  if action='visit' then
    if experiments and uid is null and event_key in ('preview_viewed','preview_filtered')
      and body->>'visitor' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    then
      insert into app_private.v7_market_visits values(today,
        extensions.digest(today::text||':'||(body->>'visitor'),'sha256'),event_key) on conflict do nothing;
    end if;
    return 'true'::jsonb;
  end if;

  if app_private.active(uid) is distinct from true then raise exception '가입을 완료한 뒤 이용할 수 있어요.'; end if;
  perform app_private.limit_action(uid,'v7_market',75);

  if action in ('cohort','track') then
    if not experiments then return 'null'::jsonb; end if;
    select cohort into cohort_key from app_private.v7_market_assignments where user_id=uid;
    if cohort_key is null and action='cohort' then
      insert into app_private.v7_market_assignments(user_id,cohort) values(uid,
        (array['A','B','C'])[1+mod(get_byte(extensions.digest('v7-market-1:'||uid::text,'sha256'),0),3)])
        on conflict(user_id) do nothing;
      select cohort into cohort_key from app_private.v7_market_assignments where user_id=uid;
    end if;
    if action='cohort' then return jsonb_build_object('cohort',cohort_key); end if;
    if cohort_key is not null and event_key in ('people_browsed','activities_browsed','opportunity_viewed','proposal_viewed') then
      insert into public.audit_logs(actor,event,created_at) values(uid,'v7_market_'||event_key,now()) on conflict do nothing;
    end if;
    return 'null'::jsonb;
  end if;

  if action='my_wait' then
    return coalesce((select jsonb_agg(jsonb_build_object('id',id,'region',region,'activity',activity,'slot',slot,'status',status)
      order by created_at desc,id) from app_private.v7_market_wait where user_id=uid and status<>'WITHDRAWN'),'[]'::jsonb);
  end if;
  if action='wait' then
    if not exists(select 1 from app_private.v7_market_campaigns c join app_private.intent_activities a on a.id=c.activity
      where (c.region,c.activity,c.slot)=(region_key,activity_key,slot_key) and c.enabled and a.active)
    then raise exception '지금 등록할 수 있는 활동과 시간대를 골라 주세요.'; end if;
    insert into app_private.v7_market_wait(user_id,region,activity,slot) values(uid,region_key,activity_key,slot_key)
      on conflict(user_id,region,activity,slot) do update set status='WAITING',created_at=now()
      where v7_market_wait.status='WITHDRAWN';
    return 'true'::jsonb;
  end if;
  if action='withdraw' then
    update app_private.v7_market_wait set status='WITHDRAWN' where id::text=body->>'id' and user_id=uid;
    return 'true'::jsonb;
  end if;

  if action='ops_access' then return to_jsonb(app_private.can_operate_content(uid)); end if;
  if not app_private.can_operate_content(uid) then raise exception '운영 권한이 필요해요.'; end if;
  if action='ops_catalog' then
    return jsonb_build_object(
      'enabled',experiments,'canRunExperiment',app_private.is_admin(uid),
      'activities',coalesce((select jsonb_agg(jsonb_build_object('id',id,'label',label) order by label,id)
        from app_private.intent_activities where active),'[]'::jsonb),
      'campaigns',coalesce((select jsonb_agg(jsonb_build_object('region',c.region,'activity',c.activity,'slot',c.slot,
        'label',a.label,'enabled',c.enabled) order by c.region,c.activity,c.slot)
        from app_private.v7_market_campaigns c join app_private.intent_activities a on a.id=c.activity),'[]'::jsonb),
      'queue',coalesce((select jsonb_agg(jsonb_build_object('id',q.id,'region',q.region,'activity',q.activity,'slot',q.slot,
        'status',q.status,'canReview',app_private.v7_market_can_review(q.entry)) order by q.created_at,q.id)
        from (select m.*,m as entry from app_private.v7_market_wait m where status='WAITING'
          and app_private.active(user_id) order by created_at,id limit 40) q),'[]'::jsonb));
  end if;
  if action='ops_campaign' then
    if region_key is null or region_key not in ('seoul-northwest','seoul-southwest','seoul-northeast','seoul-southeast')
      or slot_key is null or slot_key not in ('weekday-evening','weekend')
      or not exists(select 1 from app_private.intent_activities where id=activity_key)
      or jsonb_typeof(body->'enabled') is distinct from 'boolean'
    then raise exception '지역, 활동, 시간대와 운영 상태를 확인해 주세요.'; end if;
    insert into app_private.v7_market_campaigns values(region_key,activity_key,slot_key,(body->>'enabled')::boolean)
      on conflict(region,activity,slot) do update set enabled=excluded.enabled;
  elsif action='ops_supply' then
    if not exists(select 1 from app_private.v7_market_campaigns where (region,activity,slot)=(region_key,activity_key,slot_key))
      or not exists(select 1 from app_private.group_recruitment_settings r where r.group_id::text=body->>'groupId'
        and r.status='OPEN' and activity_key=any(r.activity_ids) and region_key=app_private.v7_market_region(r.area))
    then raise exception '선택한 활동과 지역에서 공개 모집 중인 모임을 확인해 주세요.'; end if;
    insert into app_private.v7_market_supply values((body->>'groupId')::uuid,region_key,activity_key,slot_key)
      on conflict(group_id) do update set region=excluded.region,activity=excluded.activity,slot=excluded.slot;
  elsif action='ops_unlist' then
    delete from app_private.v7_market_supply where group_id::text=body->>'groupId';
  elsif action='ops_review' then
    select * into w from app_private.v7_market_wait where id::text=body->>'id' and status='WAITING' for update;
    if not found or not app_private.v7_market_can_review(w) then raise exception '현재 조건에 맞는 공개 모집이 없어요.'; end if;
    update app_private.v7_market_wait set status='READY' where id=w.id;
    insert into public.notifications(user_id,title,body,path,created_at) values(w.user_id,'희망 활동을 다시 찾아봤어요',
      '조건에 맞는 공개 모집이 있어요. 상세 조건을 확인해 주세요.','/try-together',now());
  elsif action='ops_experiment' then
    if not app_private.is_admin(uid) or jsonb_typeof(body->'enabled') is distinct from 'boolean' then
      raise exception '최고관리자 확인이 필요해요.';
    end if;
    update app_private.v7_market_experiment set enabled=(body->>'enabled')::boolean;
  else
    raise exception '지원하지 않는 요청입니다.';
  end if;
  return 'true'::jsonb;
end
$$;

create unique index audit_v7_market_observation_day on public.audit_logs(actor,event,date_trunc('day',created_at at time zone 'Asia/Seoul'))
  where event in ('v7_market_people_browsed','v7_market_activities_browsed','v7_market_opportunity_viewed','v7_market_proposal_viewed');

revoke execute on function app_private.v7_market_open_supply(), app_private.v7_market_region(text),
  app_private.v7_market_can_review(app_private.v7_market_wait), public.v7_market(text,jsonb) from public,anon,authenticated;
grant execute on function public.v7_market(text,jsonb) to anon,authenticated;

-- Milestones come from database transitions. Audit entity references stay private.
create function app_private.v7_market_record(uid uuid, event_name text, subject_id uuid) returns void
language sql set search_path='' as $$
  insert into public.audit_logs(actor,event,entity,created_at)
  select uid,'v7_market_'||event_name,subject_id,now()
  from app_private.v7_market_assignments a cross join app_private.v7_market_experiment e
  where a.user_id=uid and e.enabled
$$;

create function app_private.v7_market_milestone() returns trigger
language plpgsql set search_path='' as $$
begin
  if tg_table_name='user_intents' then
    if new.status='active' and not new.legacy and new.method='offline'
      and (tg_op='INSERT' or old.status is distinct from new.status) then
      perform app_private.v7_market_record(new.user_id,'intent_registered',new.id);
    end if;
  elsif tg_table_name='social_stories' then
    if tg_op='INSERT' or old.id is distinct from new.id then
      perform app_private.v7_market_record(new.user_id,
        case when new.activity_id is null then 'story_published' else 'activity_story_published' end,new.id);
    end if;
  elsif tg_table_name='v7_participants' then
    if tg_op='INSERT' or old.status is distinct from new.status then
      perform app_private.v7_market_record(new.user_id,
        case new.status when 'INVITED' then 'invited' when 'JOINED' then 'joined' else 'withdrawn' end,new.proposal_id);
    end if;
    if new.consent_version is not null and (tg_op='INSERT' or old.consent_version is distinct from new.consent_version) then
      perform app_private.v7_market_record(new.user_id,'consented',new.proposal_id);
    end if;
    if new.checked_at is not null and (tg_op='INSERT' or old.checked_at is distinct from new.checked_at) then
      perform app_private.v7_market_record(new.user_id,'checked_in',new.proposal_id);
    end if;
  elsif tg_table_name='v7_proposals' then
    if tg_op='INSERT' then
      perform app_private.v7_market_record(new.host,'proposal_sent',new.id);
    elsif old.version<>new.version then
      perform app_private.v7_market_record(new.host,'proposal_revised',new.id);
    end if;
    if tg_op='UPDATE' and old.status is distinct from new.status then
      if new.status='CONFIRMED' then
        perform app_private.v7_market_record(p.user_id,'confirmed',new.id) from app_private.v7_participants p
        where p.proposal_id=new.id and p.status='JOINED' and p.consent_version=new.version;
      elsif new.status in ('CANCELLED','INVALIDATED') then
        perform app_private.v7_market_record(new.host,'cancelled',new.id);
      end if;
    end if;
  elsif tg_table_name='groups' and new.activated_at is not null
    and (tg_op='INSERT' or old.activated_at is null) then
    perform app_private.v7_market_record(new.creator,'group_activated',new.id);
  end if;
  return new;
end
$$;

create trigger v7_market_intent_event after insert or update of status on app_private.user_intents
  for each row execute function app_private.v7_market_milestone();
create trigger v7_market_story_event after insert or update of id on app_private.social_stories
  for each row execute function app_private.v7_market_milestone();
create trigger v7_market_proposal_event after insert or update of status,version on app_private.v7_proposals
  for each row execute function app_private.v7_market_milestone();
create trigger v7_market_participant_event after insert or update of status,consent_version,checked_at on app_private.v7_participants
  for each row execute function app_private.v7_market_milestone();
create trigger v7_market_group_event after insert or update of activated_at on public.groups
  for each row execute function app_private.v7_market_milestone();

create function public.v7_market_metrics(month_start date) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  first_at timestamptz := month_start::timestamp at time zone 'Asia/Seoul';
  last_at timestamptz := (month_start+interval '1 month') at time zone 'Asia/Seoul';
  result jsonb;
begin
  if app_private.mock() then return '{}'::jsonb; end if;
  if month_start is null or extract(day from month_start)<>1 or last_at+interval '30 days'>now() then
    raise exception '종료 후 30일이 지난 집계 월의 첫 날짜를 입력해 주세요.';
  end if;

  with assigned as materialized (
    select a.user_id,a.cohort,a.assigned_at,u.created_at as signed_up
    from app_private.v7_market_assignments a join auth.users u on u.id=a.user_id
    where a.assigned_at<last_at and not exists(select 1 from public.identity_verifications i
      where i.user_id=a.user_id and i.provider='mock')
  ), events as materialized (
    select a.cohort,l.actor,l.event,l.entity,l.created_at
    from public.audit_logs l join assigned a on a.user_id=l.actor
    where l.event ~ '^v7_market_' and l.created_at>=greatest(first_at,a.assigned_at) and l.created_at<last_at+interval '30 days'
  ), requested as (
    select cohort,actor,min(created_at) as requested_at from events where created_at<last_at
      and event in ('v7_market_intent_registered','v7_market_proposal_sent','v7_market_joined') group by cohort,actor
  ), request_outcomes as (
    select r.cohort,
      app_private.v5_rate(count(*) filter(where exists(select 1 from events e where e.actor=r.actor
        and e.event='v7_market_confirmed' and e.created_at between r.requested_at and r.requested_at+interval '7 days')),count(*)) as confirmed7,
      app_private.v5_rate(count(*) filter(where exists(select 1 from events e where e.actor=r.actor
        and e.event='v7_market_checked_in' and e.created_at>=r.requested_at)),count(*)) as checked_in
    from requested r group by r.cohort
  ), participants as (
    select cohort,actor,entity,min(created_at) as confirmed_at from events
    where created_at<last_at and event='v7_market_confirmed' group by cohort,actor,entity
  ), invitation_outcomes as (
    select i.cohort,app_private.v5_rate(count(*) filter(where exists(select 1 from events x where x.actor=i.actor
      and x.entity=i.entity and x.event='v7_market_joined')),count(*)) as accepted
    from (select distinct cohort,actor,entity from events where created_at<last_at and event='v7_market_invited') i
    group by i.cohort
  ), attendance as materialized (
    select p.id,p.starts_at,x.user_id
    from app_private.v7_proposals p join app_private.v7_participants x on x.proposal_id=p.id
    cross join public.app_config c
    where p.status='CONFIRMED' and x.consent_version=p.version and p.starts_at<last_at+interval '30 days'
      and x.checked_at between p.verified_at-make_interval(mins=>c.overlap_minutes) and p.verified_at
      and not exists(select 1 from public.identity_verifications i where i.user_id=x.user_id and i.provider='mock')
  ), first_meetings as (
    select user_id,min(starts_at) as start_at from attendance join assigned using(user_id) group by user_id,assigned_at
    having min(starts_at)>=first_at and min(starts_at)<last_at
      and min(starts_at)>=assigned_at
  ), same_counterpart as (
    select distinct a.user_id from attendance a join attendance b on b.id=a.id and a.user_id<>b.user_id
    join attendance later on later.user_id=a.user_id and later.id<>a.id
    join attendance other on other.user_id=b.user_id and other.id=later.id
    where later.starts_at>=first_at and later.starts_at<last_at and later.starts_at>a.starts_at
  ), cohort_summary as (
    select a.cohort,jsonb_build_object(
      'signups',case when count(*) filter(where a.signed_up>=first_at and a.signed_up<last_at)>=5
        then count(*) filter(where a.signed_up>=first_at and a.signed_up<last_at) end,
      'monthlySameCounterpartUsers',(select case when count(*)>=5 then count(*) end
        from same_counterpart t join assigned x using(user_id) where x.cohort=a.cohort),
      'confirmedWithin7DaysPct',(select confirmed7 from request_outcomes r where r.cohort=a.cohort),
      'requesterCheckedInPct',(select checked_in from request_outcomes r where r.cohort=a.cohort),
      'requesterAttendancePct',(select app_private.v5_rate(count(*) filter(where exists(select 1 from attendance t
        where t.user_id=r.actor and t.starts_at>=r.requested_at)),count(*)) from requested r where r.cohort=a.cohort),
      'invitedAcceptedPct',(select accepted from invitation_outcomes i where i.cohort=a.cohort),
      'participantCheckedInPct',(select app_private.v5_rate(count(*) filter(where exists(select 1 from events e
        where (e.actor,e.entity)=(p.actor,p.entity) and e.event='v7_market_checked_in')),count(*))
        from participants p where p.cohort=a.cohort),
      'participantAttendancePct',(select app_private.v5_rate(count(*) filter(where exists(select 1 from attendance t
        where (t.user_id,t.id)=(p.actor,p.entity))),count(*)) from participants p where p.cohort=a.cohort),
      'confirmedCancellationPct',(select app_private.v5_rate(count(*) filter(where exists(select 1 from events e
        where e.entity=p.entity and e.event='v7_market_cancelled' and e.created_at>=p.confirmed_at)),count(*))
        from participants p where p.cohort=a.cohort),
      'firstMeetingMedianHours',(select case when count(*)>=5
        then round((percentile_cont(.5) within group(order by extract(epoch from (f.start_at-r.requested_at))/3600))::numeric) end
        from requested r join first_meetings f on f.user_id=r.actor
        where r.cohort=a.cohort and f.start_at>=r.requested_at),
      'reparticipation30DaysPct',(select app_private.v5_rate(count(*) filter(where exists(select 1 from attendance t
        where t.user_id=f.user_id and t.starts_at>f.start_at and t.starts_at<=f.start_at+interval '30 days')),count(*))
        from first_meetings f join assigned x using(user_id) where x.cohort=a.cohort),
      'sameCounterpart30DaysPct',(select app_private.v5_rate(count(*) filter(where exists(
        select 1 from attendance aa join attendance bb on bb.id=aa.id and aa.user_id<>bb.user_id
        join attendance cc on cc.user_id=aa.user_id and cc.starts_at>aa.starts_at and cc.starts_at<=aa.starts_at+interval '30 days'
        join attendance dd on dd.user_id=bb.user_id and dd.id=cc.id
        where aa.user_id=f.user_id and aa.starts_at=f.start_at)),count(*))
        from first_meetings f join assigned x using(user_id) where x.cohort=a.cohort),
      'events',(select coalesce(jsonb_object_agg(event,counts),'{}'::jsonb) from (
        select event,count(distinct (actor,entity)) as counts from events e where e.cohort=a.cohort and e.created_at<last_at
        group by event having count(distinct actor)>=5
      ) e)
    ) as summary from assigned a group by a.cohort
  )
  select jsonb_build_object('month',month_start,
    'members',(select coalesce(jsonb_object_agg(cohort,summary),'{}'::jsonb) from cohort_summary),
    'preview',(select coalesce(jsonb_object_agg(event,visits),'{}'::jsonb) from (
      select event,count(*) as visits from app_private.v7_market_visits where day>=month_start and day<(last_at at time zone 'Asia/Seoul')::date
      group by event having count(*)>=5
    ) v))
  into result;
  return result;
end
$$;

revoke execute on function app_private.v7_market_record(uuid,text,uuid),app_private.v7_market_milestone(),
  public.v7_market_metrics(date) from public,anon,authenticated;
grant execute on function public.v7_market_metrics(date) to service_role;
