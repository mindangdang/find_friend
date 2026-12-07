create table app_private.v7_policy (
  singleton boolean primary key default true check(singleton),
  min_people int not null default 3 check(min_people between 3 and 4),
  max_people int not null default 4 check(max_people between min_people and 4),
  mock_deposit_amount int not null default 0 check(mock_deposit_amount between 0 and 100000),
  enabled boolean not null default true
);
insert into app_private.v7_policy default values;

-- Public venues are operator-curated. A participant can never submit their own coordinates.
create table app_private.v7_venues (
  id text primary key, label text not null, area text not null, address text not null,
  point extensions.geography(Point,4326) not null, enabled boolean not null default true
);
insert into app_private.v7_venues values
  ('oil-tank','문화비축기지','마포구','서울특별시 마포구 증산로 87',app_private.points(126.8933,37.5695)),
  ('mangwon','망원한강공원','마포구','서울특별시 마포구 마포나루길 467',app_private.points(126.8959,37.5539)),
  ('grand-park','서울어린이대공원','광진구','서울특별시 광진구 능동로 216',app_private.points(127.0788,37.5507));

create table app_private.v7_proposals (
  id uuid primary key default gen_random_uuid(),
  host uuid references public.profiles on delete set null,
  activity text not null references app_private.intent_activities,
  purpose text not null,
  venue text not null references app_private.v7_venues,
  starts_at timestamptz not null, ends_at timestamptz not null check(ends_at>starts_at),
  budget int not null check(budget between 0 and 10000000),
  deposit_amount int not null default 0 check(deposit_amount between 0 and 100000),
  min_people int not null check(min_people between 3 and 4),
  max_people int not null check(max_people between min_people and 4),
  open boolean not null, request_id uuid not null, unique(host,request_id),
  story_id uuid, story_target uuid, check((story_id is null)=(story_target is null)),
  status text not null default 'PROPOSED' check(status in ('PROPOSED','CONSENT_PENDING','CONFIRMED','CANCELLED','INVALIDATED')),
  version int not null default 1 check(version>0),
  created_at timestamptz not null, expires_at timestamptz not null check(expires_at<starts_at),
  verified_at timestamptz
);
create index v7_proposals_open on app_private.v7_proposals(activity,purpose,expires_at) where status='PROPOSED' and open;
create index v7_proposals_time on app_private.v7_proposals(starts_at,ends_at) where status='CONFIRMED';

create table app_private.v7_participants (
  proposal_id uuid references app_private.v7_proposals on delete cascade,
  user_id uuid references public.profiles on delete cascade,
  status text not null check(status in ('INVITED','JOINED','WITHDRAWN')),
  consent_version int,
  checked_at timestamptz,
  primary key(proposal_id,user_id)
);
create index v7_participants_user on app_private.v7_participants(user_id,proposal_id);
create table app_private.v7_mock_deposits (
  proposal_id uuid, user_id uuid, version int not null check(version>0),
  amount int not null check(amount between 1 and 100000),
  held_at timestamptz not null, refunded_at timestamptz,
  primary key(proposal_id,version,user_id),
  foreign key(proposal_id,user_id) references app_private.v7_participants on delete cascade
);
alter table app_private.v7_mock_deposits enable row level security;
revoke all on app_private.v7_mock_deposits from public, anon, authenticated;

create function app_private.v7_release_mock_deposits() returns trigger
language plpgsql set search_path='' as $$
begin
  if new.status='CANCELLED' or old.version<>new.version then
    update app_private.v7_mock_deposits set refunded_at=app_private.clock()
    where proposal_id=new.id and refunded_at is null;
  end if;
  return new;
end $$;
revoke all on function app_private.v7_release_mock_deposits() from public, anon, authenticated;
create trigger v7_release_mock_deposits after update of status,version on app_private.v7_proposals
  for each row execute function app_private.v7_release_mock_deposits();

create table app_private.v7_checkin_challenges (
  proposal_id uuid, user_id uuid, version int not null, nonce uuid not null,
  issued_at timestamptz not null,
  primary key(proposal_id,user_id),
  foreign key(proposal_id,user_id) references app_private.v7_participants on delete cascade
);
create table app_private.v7_coordination (
  id uuid primary key default gen_random_uuid(), proposal_id uuid not null,
  author uuid not null, version int not null, body text not null check(length(body) between 1 and 300),
  sent_at timestamptz not null,
  foreign key(proposal_id,author) references app_private.v7_participants on delete cascade
);
create index v7_coordination_version on app_private.v7_coordination(proposal_id,version,sent_at desc,id);

alter table app_private.v7_policy enable row level security;
alter table app_private.v7_venues enable row level security;
alter table app_private.v7_proposals enable row level security;
alter table app_private.v7_participants enable row level security;
alter table app_private.v7_checkin_challenges enable row level security;
alter table app_private.v7_coordination enable row level security;
revoke all on app_private.v7_policy,app_private.v7_venues,app_private.v7_proposals,app_private.v7_participants,
  app_private.v7_checkin_challenges,app_private.v7_coordination from public,anon,authenticated;

create function app_private.v7_status(p app_private.v7_proposals) returns text
language sql stable set search_path='' as $$
  select case
    when p.status in ('PROPOSED','CONSENT_PENDING') and p.expires_at<=app_private.clock() then 'EXPIRED'
    when p.status='CONFIRMED' and greatest(p.ends_at,p.starts_at+make_interval(mins=>c.checkin_after))<app_private.clock()
      then 'COMPLETED' else p.status end
  from public.app_config c
$$;

create function app_private.v7_members(pid uuid,include_invited boolean default false) returns uuid[]
language sql stable set search_path='' as $$
  select coalesce(array_agg(user_id order by user_id),'{}') from app_private.v7_participants
  where proposal_id=pid and (status='JOINED' or (include_invited and status='INVITED'))
$$;

create function app_private.v7_conflict(who uuid,from_at timestamptz,to_at timestamptz,excluded uuid) returns boolean
language sql stable set search_path='' as $$
  select exists(select 1 from app_private.v7_proposals p
    join app_private.v7_participants m on m.proposal_id=p.id and m.status='JOINED'
    where m.user_id=who and p.id is distinct from excluded and p.status='CONFIRMED'
      and tstzrange(p.starts_at,p.ends_at,'[)') && tstzrange(from_at,to_at,'[)'))
    or exists(select 1 from public.meetings m join public.meeting_participants p
      on (p.meeting_id,p.version)=(m.id,m.version) and p.user_id=who
      where m.status in ('CONFIRMED','VERIFIED') and p.state in ('ATTENDING','CHECKED_IN')
        and m.starts_at<to_at and m.starts_at+interval '2 hours'>from_at)
    or exists(select 1 from app_private.lightning_meetings m
      where app_private.lightning_status(m)='CONFIRMED' and m.starts_at<to_at and m.starts_at+interval '15 minutes'>from_at
        and (m.host=who or exists(select 1 from app_private.lightning_invitations i
          where i.meeting_id=m.id and i.recipient=who and i.status='ACCEPTED')))
$$;

-- The story feature verifies its own source and scope. Calls are resolved at runtime after migrations.
create function app_private.v7_story_match(p app_private.v7_proposals) returns boolean
language plpgsql stable set search_path='' as $$
declare offer jsonb;
begin
  if p.story_id is null then return true; end if;
  if not exists(select 1 from app_private.v7_preferences where user_id=p.story_target and discoverable)
    or not app_private.v7_pair(p.host,p.story_target) then return false; end if;
  offer:=app_private.story_opportunity(p.host,p.story_target,p.story_id,p.activity);
  return offer is not null and (offer->>'purpose' is null or offer->>'purpose'=p.purpose)
    and ((offer->>'availableAt') is null or (offer->>'availableAt')::timestamptz=p.starts_at)
    and ((offer->>'durationMinutes') is null or
      make_interval(mins=>(offer->>'durationMinutes')::int)<=p.ends_at-p.starts_at)
    and ((offer->>'budgetMax') is null or p.budget<=(offer->>'budgetMax')::int);
end $$;

create function app_private.v7_compatible(p app_private.v7_proposals,roster uuid[],allow_missing boolean default false)
returns boolean language sql stable set search_path='' as $$
  select p.host is not null and p.host=any(roster) and cardinality(roster)<=p.max_people
    and (allow_missing or cardinality(roster)>=p.min_people)
    and app_private.v7_story_match(p)
    and exists(select 1 from app_private.v7_venues v where v.id=p.venue and v.enabled)
    and exists(select 1 from app_private.intent_policies pp where pp.purpose=p.purpose and pp.method='offline' and pp.enabled)
    and exists(select 1 from app_private.intent_activities a where a.id=p.activity and a.active)
    and not exists(select 1 from unnest(roster) u where app_private.active(u) is distinct from true
      or app_private.v7_conflict(u,p.starts_at,p.ends_at,p.id))
    and not exists(select 1 from unnest(roster) a cross join unnest(roster) b where a<b and not app_private.v7_pair(a,b))
    and not exists(select 1 from unnest(roster) u cross join app_private.v7_venues v
      where u<>p.host and v.id=p.venue
        and (u is distinct from p.story_target or exists(select 1 from app_private.v7_offers(p.host,u,p.activity,p.purpose,null)))
        and not app_private.v7_proposable(p.host,u,p.activity,p.purpose,
        greatest(p.min_people,cardinality(roster)),p.starts_at,p.ends_at,v.area,p.budget))
$$;

create function app_private.v7_can_join(uid uuid,p app_private.v7_proposals) returns boolean
language sql stable set search_path='' as $$
  select p.open and p.host<>uid and app_private.v7_status(p)='PROPOSED'
    and not exists(select 1 from app_private.v7_participants x where x.proposal_id=p.id and x.user_id=uid)
    and app_private.v7_compatible(p,array_append(app_private.v7_members(p.id,true),uid),true)
$$;

create function app_private.v7_safe_roster(uid uuid,p app_private.v7_proposals) returns boolean
language sql stable set search_path='' as $$
  select app_private.active(p.host) and not exists(select 1 from unnest(app_private.v7_members(p.id)) a
    where app_private.active(a) is distinct from true or (a<>uid and app_private.discovery_blocked(uid,a)))
    and not exists(select 1 from unnest(app_private.v7_members(p.id)) a
      cross join unnest(app_private.v7_members(p.id)) b where a<b and app_private.discovery_blocked(a,b))
$$;

create function app_private.v7_card(uid uuid,p app_private.v7_proposals) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('id',p.id,'activity',p.activity,'activityLabel',a.label,'purpose',p.purpose,
    'status',case when not safety.ok and app_private.v7_status(p) in ('PROPOSED','CONSENT_PENDING','CONFIRMED')
      then 'INVALIDATED' else app_private.v7_status(p) end,
    'myStatus',mine.status,'host',p.host=uid,'version',p.version,'now',app_private.clock(),
    'startsAt',p.starts_at,'endsAt',p.ends_at,'expiresAt',p.expires_at,'area',v.area,
    'venueId',case when safety.ok and mine.status in ('INVITED','JOINED') then v.id end,
    'venue',case when safety.ok and mine.status in ('INVITED','JOINED') then v.label end,
    'address',case when safety.ok and mine.status in ('INVITED','JOINED') then v.address end,
    'budget',p.budget,'depositAmount',p.deposit_amount,'minPeople',p.min_people,'maxPeople',p.max_people,
    'myDeposit',case when dep.held_at is null then null
      when dep.refunded_at is not null or app_private.v7_status(p) in ('CANCELLED','EXPIRED') then 'REFUNDED'
      when app_private.v7_status(p)='COMPLETED' or not safety.ok then 'UNDER_REVIEW' else 'HELD' end,
    'people',case when safety.ok and mine.status in ('INVITED','JOINED') then coalesce((
      select jsonb_agg(jsonb_build_object('id',r.user_id,'nickname',r.nickname) order by r.nickname,r.user_id)
      from public.profiles r where r.user_id=any(app_private.v7_members(p.id))), '[]') else '[]' end,
    'joined',cardinality(app_private.v7_members(p.id)),'canJoin',safety.ok and app_private.v7_can_join(uid,p),
    'myConsent',coalesce(mine.consent_version=p.version,false),'checkedIn',mine.checked_at is not null,
    'verified',p.verified_at is not null,
    'canCheckIn',coalesce(safety.ok and p.status='CONFIRMED' and mine.status='JOINED' and mine.checked_at is null
      and mine.consent_version=p.version and app_private.clock() between p.starts_at-make_interval(mins=>c.checkin_before)
        and p.starts_at+make_interval(mins=>c.checkin_after),false),
    'canChat',coalesce(safety.ok and app_private.v7_status(p) in ('PROPOSED','CONSENT_PENDING','CONFIRMED')
      and mine.status='JOINED',false))
  from app_private.v7_venues v join app_private.intent_activities a on a.id=p.activity cross join public.app_config c
  cross join lateral (select app_private.v7_safe_roster(uid,p) as ok) safety
  left join app_private.v7_participants mine on mine.proposal_id=p.id and mine.user_id=uid
  left join app_private.v7_mock_deposits dep on dep.proposal_id=p.id and dep.user_id=uid and dep.version=p.version
  where v.id=p.venue and (mine.user_id is not null or app_private.v7_can_join(uid,p))
$$;

-- Candidate and combination caps keep the search bounded. Only explicit time intersections are suggested.
create function app_private.v7_combinations(uid uuid,aid text,why text,focus uuid) returns jsonb
language sql stable set search_path='' as $$
  with policy as materialized (select * from app_private.v7_policy where enabled),
  options as materialized (
    select (v->>'id')::uuid id, (v->>'minutes')::int minutes from jsonb_array_elements(app_private.v7_options(uid,aid,null,why)) v
    where (v->>'matched')::boolean order by (v->>'id')::uuid=focus desc,(v->>'minutes')::int,(v->>'id')::uuid limit 9
  ), pairs as materialized (
    select array[uid,a.id,b.id] roster,greatest(a.minutes,b.minutes,app_private.minutes(a.id,b.id)) distance
    from options a join options b on a.id<b.id and app_private.v7_pair(a.id,b.id)
  ), rosters as (
    select roster,distance from pairs cross join policy where min_people=3 and (focus is null or focus=any(roster))
    union all
    select array_append(p.roster,c.id),greatest(p.distance,c.minutes,app_private.minutes(p.roster[2],c.id),
      app_private.minutes(p.roster[3],c.id))
    from pairs p join options c on p.roster[3]<c.id
    cross join policy where max_people=4 and (focus is null or focus in (p.roster[2],p.roster[3],c.id))
      and app_private.v7_pair(p.roster[2],c.id) and app_private.v7_pair(p.roster[3],c.id)
  ), windows as materialized (
    select p.user_id,p.slot,p.region,p.duration from (
      select i.user_id,w.slot,i.region,greatest(coalesce(i.duration_minutes,0),60) duration,
        row_number() over(partition by i.user_id order by lower(w.slot),i.id) ordinal
      from app_private.user_intents i join app_private.user_intent_activities ia on ia.intent_id=i.id and ia.activity_id=aid
      cross join lateral app_private.intent_slots(i.availability,i.timezone,app_private.clock()+interval '2 hours',
        app_private.clock()+interval '14 days') w(slot)
      where (i.user_id=uid or i.user_id in (select id from options)) and i.status='active'
        and i.starts_at<=app_private.clock() and i.expires_at>app_private.clock() and i.method='offline' and i.purpose=why
        and (i.combination='any' or (select count(*) from app_private.user_intent_activities where intent_id=i.id)=1)
        and (i.user_id=uid or app_private.intent_publishable(i,app_private.v7_audience(uid,i.user_id)))
        and upper(w.slot)-lower(w.slot)>=make_interval(mins=>greatest(coalesce(i.duration_minutes,0),60))
    ) p where p.ordinal<=12
  ), scored as materialized (
    select p.roster,p.distance,plan.* from rosters p cross join lateral (
      select v.id as venue_id,v.label as venue_label,v.area,choice.start_at,choice.finish_at
      from app_private.v7_venues v cross join lateral (
        select bounds.start_at,bounds.start_at+make_interval(mins=>length.minutes) finish_at
        from (select distinct lower(w.slot) start_at from windows w where w.user_id=any(p.roster)) bounds
        cross join (select distinct w.duration minutes from windows w where w.user_id=any(p.roster)) length
      ) choice
      where v.enabled and exists(select 1 from windows w where w.user_id=uid
        and (w.region is null or app_private.intent_normalize(w.region)=app_private.intent_normalize(v.area))
        and w.slot @> tstzrange(choice.start_at,choice.finish_at,'[)')
        and choice.finish_at-choice.start_at>=make_interval(mins=>w.duration))
      and not exists(select 1 from unnest(p.roster) person
        where app_private.v7_conflict(person,choice.start_at,choice.finish_at,null)
          or (person<>uid and not exists(select 1 from app_private.v7_offers(uid,person,aid,why,cardinality(p.roster),
            choice.start_at,choice.finish_at,v.area,0) o where exists(
              select 1 from app_private.intent_slots(o.availability,o.timezone,choice.start_at,choice.finish_at) w
              where w @> tstzrange(choice.start_at,choice.finish_at,'[)')))))
      order by choice.start_at,choice.finish_at,v.id limit 1
    ) plan order by p.distance,plan.start_at,p.roster limit 5
  )
  select coalesce(jsonb_agg(jsonb_build_object('ids',s.roster[2:4],'names',(
    select jsonb_agg(p.nickname order by array_position(s.roster,p.user_id)) from public.profiles p
    where p.user_id=any(s.roster[2:4])),'venueId',s.venue_id,'venue',s.venue_label,'area',s.area,
    'startsAt',s.start_at,'endsAt',s.finish_at,'minutes',s.distance) order by s.distance,s.start_at,s.roster),'[]')
  from scored s
$$;

create function app_private.v7_terms(p app_private.v7_proposals,body jsonb) returns app_private.v7_proposals
language plpgsql stable set search_path='' as $$
declare t timestamptz:=app_private.clock();
begin
  p.venue:=body->>'venueId';
  p.starts_at:=(body->>'startsAt')::timestamptz;
  p.ends_at:=(body->>'endsAt')::timestamptz;
  p.budget:=(body->>'budget')::int;
  if p.starts_at is null or p.starts_at<t+interval '15 minutes' or p.starts_at>t+interval '14 days'
    or p.ends_at is null or p.ends_at-p.starts_at not between interval '15 minutes' and interval '8 hours'
    or p.budget is null or p.budget not between 0 and 10000000
    or not exists(select 1 from app_private.v7_venues where id=p.venue and enabled)
    then raise exception '공개 장소, 14일 이내 일정, 1인 예산을 확인해 주세요.'; end if;
  p.expires_at:=least(t+interval '72 hours',p.starts_at-interval '5 minutes');
  return p;
end $$;

create function app_private.v7_checkin(uid uuid,p app_private.v7_proposals,action text,body jsonb) returns jsonb
language plpgsql set search_path='' as $$
declare t timestamptz:=app_private.clock(); observed timestamptz:=clock_timestamp(); issued timestamptz;
  measured timestamptz; challenge uuid; accuracy numeric; venue_point extensions.geography; c public.app_config%rowtype;
begin
  if p.status='CONFIRMED' and exists(select 1 from app_private.v7_participants
    where proposal_id=p.id and user_id=uid and checked_at is not null)
    then return jsonb_build_object('status','CHECKED_IN'); end if;
  if (app_private.v7_card(uid,p)->'canCheckIn') is distinct from 'true'::jsonb then
    raise exception '지금은 체크인할 수 없어요.';
  end if;
  if action='challenge' then
    challenge:=gen_random_uuid();
    insert into app_private.v7_checkin_challenges values(p.id,uid,p.version,challenge,observed)
    on conflict(proposal_id,user_id) do update set version=excluded.version,nonce=excluded.nonce,issued_at=excluded.issued_at;
    return jsonb_build_object('nonce',challenge,'expiresAt',observed+interval '2 minutes');
  end if;
  delete from app_private.v7_checkin_challenges attempt where attempt.proposal_id=p.id and attempt.user_id=uid
    and attempt.version=p.version and attempt.nonce::text=body->>'nonce'
    and observed<=attempt.issued_at+interval '2 minutes' returning attempt.issued_at into issued;
  if issued is null then return jsonb_build_object('status','RETRY','message','위치 요청을 다시 시작해 주세요.'); end if;
  select * into c from public.app_config;
  select point into venue_point from app_private.v7_venues where id=p.venue;
  begin
    measured:=(body->>'measuredAt')::timestamptz;
    accuracy:=(body->>'accuracy')::numeric;
    if not coalesce(isfinite(measured) and measured between issued-interval '5 seconds' and observed+interval '30 seconds'
      and jsonb_typeof(body->'accuracy')='number' and accuracy between 0 and c.accuracy_m
      and jsonb_typeof(body->'lon')='number' and jsonb_typeof(body->'lat')='number'
      and not coalesce((body->>'mocked')::boolean,false)
      and extensions.st_dwithin(app_private.points((body->>'lon')::float8,(body->>'lat')::float8),venue_point,c.radius_m),false)
      then return jsonb_build_object('status','RETRY','message','약속 장소 근처에서 정확한 위치를 다시 확인해 주세요.'); end if;
  exception when data_exception or raise_exception then
    return jsonb_build_object('status','RETRY','message','위치를 다시 확인해 주세요.');
  end;
  update app_private.v7_participants set checked_at=t where proposal_id=p.id and user_id=uid;
  update app_private.v7_mock_deposits set refunded_at=t where proposal_id=p.id and user_id=uid
    and version=p.version and refunded_at is null;
  perform app_private.event(uid,'v7_checkin_completed',p.id);
  if p.verified_at is null and (select count(*) from app_private.v7_participants
    where proposal_id=p.id and consent_version=p.version and checked_at between t-make_interval(mins=>c.overlap_minutes) and t)>=c.checkin_min
  then
    update app_private.v7_proposals set verified_at=t where id=p.id;
    perform app_private.event(uid,'v7_meeting_verified',p.id);
  end if;
  return jsonb_build_object('status','CHECKED_IN');
end $$;

create function public.v7_proposal(action text,body jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); pid uuid:=(body->>'id')::uuid; p app_private.v7_proposals;
  stored app_private.v7_proposals; cfg app_private.v7_policy; current_status text; mine text;
  candidates uuid[]; roster uuid[]; v int; chan jsonb; t timestamptz:=app_private.clock();
begin
  if uid is null or app_private.active(uid) is distinct from true then raise exception '가입 및 인증을 완료해 주세요.'; end if;
  if action is null or action not in ('search','list','detail','create','edit','accept','join','withdraw','freeze','consent','cancel',
    'challenge','checkin','chat','send','mock_deposit') or length(body::text)>2000 then raise exception '요청을 확인해 주세요.'; end if;
  perform app_private.limit_action(uid,'v7_proposal_'||action,case
    when action='create' then 12 when action in ('list','detail','search','chat') then 100
    when action in ('challenge','checkin') then 8 else 40 end);

  if action='search' then
    return jsonb_build_object('depositAmount',case when app_private.mock() then
        (select mock_deposit_amount from app_private.v7_policy) else 0 end,
      'venues',coalesce((select jsonb_agg(jsonb_build_object('id',id,'label',label,'area',area,
      'address',address) order by area,id) from app_private.v7_venues where enabled),'[]'),
      'open',coalesce((select jsonb_agg(card order by starts_at,id) from (
        select q.id,q.starts_at,d.card from app_private.v7_proposals q
        cross join lateral (select app_private.v7_card(uid,q) card) d
        where q.status='PROPOSED' and q.open and q.expires_at>t and q.activity=body->>'activity'
          and (nullif(body->>'purpose','') is null or q.purpose=body->>'purpose')
          and (d.card->'canJoin')='true'::jsonb order by q.starts_at,q.id limit 12) q),'[]'),
      'combinations',case when body->>'activity' is not null and body->>'purpose' is not null then
        app_private.v7_combinations(uid,body->>'activity',body->>'purpose',(body->>'person')::uuid) else '[]'::jsonb end);
  elsif action='list' then
    return (select coalesce(jsonb_agg(card order by starts_at desc,id),'[]') from (
      select q.id,q.starts_at,app_private.v7_card(uid,q) card from app_private.v7_participants r
      join app_private.v7_proposals q on q.id=r.proposal_id where r.user_id=uid
      order by q.starts_at desc,q.id limit 60) q);
  end if;

  if action not in ('detail','chat') then perform app_private.lock_state(); end if;
  select * into cfg from app_private.v7_policy;
  if action='create' then
    if not cfg.enabled then raise exception '새 약속 제안이 잠시 멈췄어요.'; end if;
    select * into stored from app_private.v7_proposals where host=uid and request_id=(body->>'requestId')::uuid;
    if found then return app_private.v7_card(uid,stored); end if;
    if jsonb_typeof(body->'people') is distinct from 'array' or jsonb_array_length(body->'people')>cfg.max_people-1
      or jsonb_typeof(body->'open') is distinct from 'boolean' then raise exception '참여할 사람을 확인해 주세요.'; end if;
    select coalesce(array_agg(distinct value::uuid),'{}') into candidates from jsonb_array_elements_text(body->'people');
    if uid=any(candidates) or (not (body->>'open')::boolean and cardinality(candidates)<cfg.min_people-1) then
      raise exception '첫 만남은 3명 이상이에요. 친구를 더 고르거나 공개 모집을 열어 주세요.';
    end if;
    p.id:=gen_random_uuid(); p.host:=uid; p.version:=1; p.status:='PROPOSED'; p.created_at:=t;
    p.min_people:=cfg.min_people; p.max_people:=cfg.max_people; p.request_id:=(body->>'requestId')::uuid;
    p.deposit_amount:=case when app_private.mock() then cfg.mock_deposit_amount else 0 end;
    p.open:=(body->>'open')::boolean; p.activity:=body->>'activity'; p.purpose:=body->>'purpose';
    p.story_id:=(body->>'story')::uuid; p.story_target:=(body->>'storyPerson')::uuid;
    if p.request_id is null or (p.story_id is not null and not coalesce(p.story_target=any(candidates),false))
      or (p.story_id is null and p.story_target is not null) then raise exception '제안의 참여 조건을 확인해 주세요.'; end if;
    p:=app_private.v7_terms(p,body);
    if app_private.v7_compatible(p,array_prepend(uid,candidates),true) is distinct from true then
      raise exception '현재 조건으로 함께 제안할 수 없어요. 사람이나 일정을 다시 골라 주세요.';
    end if;
    insert into app_private.v7_proposals select p.*;
    insert into app_private.v7_participants(proposal_id,user_id,status) values(p.id,uid,'JOINED');
    insert into app_private.v7_participants(proposal_id,user_id,status)
      select p.id,person,'INVITED' from unnest(candidates) person;
    insert into public.notifications(user_id,title,body,path,created_at)
      select person,'새 만남 제안','약속 탭에서 확인해 주세요.','/meeting-proposal/'||p.id,t from unnest(candidates) person;
    perform app_private.event(uid,'v7_proposal_created',p.id);
    return app_private.v7_card(uid,p);
  end if;

  if action in ('detail','chat') then
    select * into p from app_private.v7_proposals where id=pid;
  else
    select * into p from app_private.v7_proposals where id=pid for update;
  end if;
  if p.id is null then return null; end if;
  chan:=app_private.v7_card(uid,p);
  if action='detail' then return chan; end if;
  if chan is null then raise exception '열 수 없는 약속이에요.'; end if;
  if action='chat' then
    if chan->'canChat' is distinct from 'true'::jsonb then raise exception '참여한 사람만 약속 대화를 볼 수 있어요.'; end if;
    return (select coalesce(jsonb_agg(item order by sent_at,id),'[]') from (
      select x.sent_at,x.id,jsonb_build_object('id',x.id,'name',author.nickname,'text',x.body,'sentAt',x.sent_at) item
      from app_private.v7_coordination x join public.profiles author on author.user_id=x.author
      where x.proposal_id=p.id and x.version=p.version and not app_private.discovery_blocked(uid,x.author)
      order by x.sent_at desc,x.id desc limit 30) m);
  end if;

  current_status:=chan->>'status'; mine:=chan->>'myStatus';
  v:=(body->>'version')::int;
  if v is distinct from p.version then raise exception '약속이 변경됐어요. 최신 내용을 다시 확인해 주세요.'; end if;
  if action in ('challenge','checkin') then return app_private.v7_checkin(uid,p,action,body); end if;
  if action='withdraw' and mine='WITHDRAWN' then return chan; end if;
  if action='accept' and mine='JOINED' then return chan; end if;
  if action='consent' and current_status='CONFIRMED' and (chan->'myConsent')='true'::jsonb then return chan; end if;
  if action='cancel' and current_status='CANCELLED' and p.host=uid then return chan; end if;
  if current_status not in ('PROPOSED','CONSENT_PENDING','CONFIRMED') then raise exception '종료된 약속이에요.'; end if;

  if action='send' then
    if chan->'canChat' is distinct from 'true'::jsonb or trim(coalesce(body->>'text',''))=''
      or length(trim(body->>'text'))>300 then raise exception '대화 내용 또는 참여 권한을 확인해 주세요.'; end if;
    insert into app_private.v7_coordination(proposal_id,author,version,body,sent_at) values(p.id,uid,p.version,trim(body->>'text'),t);
  elsif action='cancel' and p.host=uid and t<p.starts_at then
    update app_private.v7_proposals set status='CANCELLED' where id=p.id;
  elsif action='withdraw' and uid<>p.host and mine in ('INVITED','JOINED') and t<p.starts_at then
    update app_private.v7_participants set status='WITHDRAWN',consent_version=null where proposal_id=p.id and user_id=uid;
    if mine='JOINED' then
      update app_private.v7_proposals set version=version+1,status=case when status='CONFIRMED'
        then 'CANCELLED' else 'PROPOSED' end where id=p.id;
    end if;
  elsif action in ('accept','join') and current_status='PROPOSED' and
    ((action='accept' and mine='INVITED') or (action='join' and (chan->'canJoin')='true'::jsonb)) then
    roster:=app_private.v7_members(p.id,true);
    if action='join' then roster:=array_append(roster,uid); end if;
    if app_private.v7_compatible(p,roster,true) is distinct from true then raise exception '현재 참여 조건을 충족할 수 없어요.'; end if;
    insert into app_private.v7_participants as r(proposal_id,user_id,status) values(p.id,uid,'JOINED')
      on conflict(proposal_id,user_id) do update set status='JOINED' where r.status='INVITED';
    update app_private.v7_proposals set version=version+1 where id=p.id;
    perform app_private.event(uid,'v7_proposal_joined',p.id);
  elsif action='edit' and p.host=uid and current_status in ('PROPOSED','CONSENT_PENDING') then
    p:=app_private.v7_terms(p,body);
    if app_private.v7_compatible(p,app_private.v7_members(p.id,true),true) is distinct from true then
      raise exception '변경된 조건이 참여 조건과 맞지 않아요.';
    end if;
    update app_private.v7_proposals set venue=p.venue,starts_at=p.starts_at,ends_at=p.ends_at,budget=p.budget,
      expires_at=p.expires_at,version=version+1,status='PROPOSED' where id=p.id;
  elsif action='freeze' and p.host=uid and current_status='PROPOSED' then
    roster:=app_private.v7_members(p.id);
    if app_private.v7_compatible(p,roster) is distinct from true then raise exception '참여 인원, 일정과 공개 범위를 다시 확인해 주세요.'; end if;
    update app_private.v7_participants set status='WITHDRAWN' where proposal_id=p.id and status='INVITED';
    update app_private.v7_proposals set status='CONSENT_PENDING',version=version+1 where id=p.id;
  elsif action='mock_deposit' and mine='JOINED' and current_status='CONSENT_PENDING' and app_private.mock()
    and p.deposit_amount>0 and (body->'agreed')='true'::jsonb then
    insert into app_private.v7_mock_deposits(proposal_id,user_id,version,amount,held_at)
      values(p.id,uid,p.version,p.deposit_amount,t) on conflict do nothing;
  elsif action='consent' and mine='JOINED' and current_status='CONSENT_PENDING' and (body->'agreed')='true'::jsonb then
    if p.deposit_amount>0 and chan->>'myDeposit' is distinct from 'HELD' then
      raise exception '먼저 이 약속 버전의 모의 보증금을 확인해 주세요.';
    end if;
    roster:=app_private.v7_members(p.id);
    if app_private.v7_compatible(p,roster) is distinct from true then raise exception '약속 조건이 바뀌었어요. 새로운 제안을 확인해 주세요.'; end if;
    update app_private.v7_participants set consent_version=p.version where proposal_id=p.id and user_id=uid;
    if not exists(select 1 from app_private.v7_participants where proposal_id=p.id and status='JOINED'
      and consent_version is distinct from p.version) then
      update app_private.v7_proposals set status='CONFIRMED' where id=p.id;
      perform app_private.event(uid,'v7_meeting_confirmed',p.id);
    end if;
  else
    raise exception '지금은 이 작업을 할 수 없어요. 약속 상태를 다시 확인해 주세요.';
  end if;
  select * into p from app_private.v7_proposals where id=pid;
  return app_private.v7_card(uid,p);
exception when data_exception or not_null_violation or check_violation then
  raise exception '약속 요청을 확인한 뒤 다시 시도해 주세요.';
end $$;

revoke all on function app_private.v7_status(app_private.v7_proposals),app_private.v7_members(uuid,boolean),
  app_private.v7_conflict(uuid,timestamptz,timestamptz,uuid),app_private.v7_story_match(app_private.v7_proposals),
  app_private.v7_compatible(app_private.v7_proposals,uuid[],boolean),app_private.v7_can_join(uuid,app_private.v7_proposals),
  app_private.v7_safe_roster(uuid,app_private.v7_proposals),app_private.v7_card(uuid,app_private.v7_proposals),
  app_private.v7_combinations(uuid,text,text,uuid),app_private.v7_terms(app_private.v7_proposals,jsonb),
  app_private.v7_checkin(uuid,app_private.v7_proposals,text,jsonb),public.v7_proposal(text,jsonb) from public,anon,authenticated;
grant execute on function public.v7_proposal(text,jsonb) to authenticated;
