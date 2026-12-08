-- Direct proposals have a fixed recipient and never enter public recruitment.
alter table app_private.v7_proposals add column direct_peer uuid;
alter table app_private.v7_proposals drop constraint v7_proposals_min_people_check;
do $$
declare constraint_name text;
begin
  select conname into strict constraint_name from pg_catalog.pg_constraint
    where conrelid='app_private.v7_proposals'::regclass
      and pg_catalog.pg_get_constraintdef(oid) like '%max_people%min_people%';
  execute format('alter table app_private.v7_proposals drop constraint %I',constraint_name);
end $$;
alter table app_private.v7_proposals add constraint v7_proposal_roster check (
    (direct_peer is null and min_people between 3 and 4 and max_people between min_people and 4)
    or (direct_peer is not null and direct_peer is distinct from host and min_people=2 and max_people=2
      and not open and deposit_amount=0 and story_id is null));
create index v82_direct_cooldown on app_private.v7_proposals(host,direct_peer,created_at desc) where direct_peer is not null;
alter table app_private.v7_policy add column direct_pair_cooldown interval not null default interval '24 hours'
  check(direct_pair_cooldown>=interval '1 hour');

create table app_private.v82_preferences (
  uid uuid primary key references public.profiles on delete cascade,
  direct_purpose text[] not null default '{}' check(direct_purpose <@ array['friend','hobby','companion','conversation','study','regular','dating']),
  show_age boolean not null default false,
  aggregate_age boolean not null default false,
  aggregate_gender boolean not null default false
);
create table app_private.v82_saved_people (
  owner uuid references public.profiles on delete cascade,
  peer uuid references public.profiles on delete cascade,
  primary key(owner,peer), check(owner<>peer)
);
alter table app_private.v82_preferences enable row level security;
alter table app_private.v82_saved_people enable row level security;
revoke all on app_private.v82_preferences,app_private.v82_saved_people from public,anon,authenticated;

create function app_private.v82_direct_allowed(sender uuid,recipient uuid,why text) returns boolean
language sql stable set search_path='' as $$
  select coalesce(app_private.v7_pair(sender,recipient) and app_private.active(sender) and app_private.active(recipient)
    and not app_private.discovery_blocked(sender,recipient)
    and exists(select 1 from app_private.v7_preferences where user_id=recipient and discoverable)
    and exists(select 1 from app_private.v82_preferences where uid=recipient and why=any(direct_purpose)),false)
$$;
revoke all on function app_private.v82_direct_allowed(uuid,uuid,text) from public,anon,authenticated;

create or replace function app_private.v7_compatible(p app_private.v7_proposals,roster uuid[],allow_missing boolean default false)
returns boolean language sql stable set search_path='' as $$
  select p.host is not null and p.host=any(roster) and cardinality(roster)<=p.max_people
    and (allow_missing or cardinality(roster)>=p.min_people)
    and app_private.v7_story_match(p)
    and exists(select 1 from app_private.v7_venues v where v.id=p.venue and v.enabled)
    and (p.direct_peer is not null and p.purpose='dating' or exists(
      select 1 from app_private.intent_policies pp where pp.purpose=p.purpose and pp.method='offline' and pp.enabled))
    and exists(select 1 from app_private.intent_activities a where a.id=p.activity and a.active)
    and not exists(select 1 from unnest(roster) u where app_private.active(u) is distinct from true
      or app_private.v7_conflict(u,p.starts_at,p.ends_at,p.id))
    and not exists(select 1 from unnest(roster) a cross join unnest(roster) b where a<b and not app_private.v7_pair(a,b))
    and (case when p.direct_peer is not null then
      cardinality(roster)=2 and p.direct_peer=any(roster) and app_private.v82_direct_allowed(p.host,p.direct_peer,p.purpose)
    else not exists(select 1 from unnest(roster) u cross join app_private.v7_venues v
      where u<>p.host and v.id=p.venue
        and (u is distinct from p.story_target or exists(select 1 from app_private.v7_offers(p.host,u,p.activity,p.purpose,null)))
        and not app_private.v7_proposable(p.host,u,p.activity,p.purpose,
        greatest(p.min_people,cardinality(roster)),p.starts_at,p.ends_at,v.area,p.budget)) end)
$$;

create or replace function app_private.v7_safe_roster(uid uuid,p app_private.v7_proposals) returns boolean
language sql stable set search_path='' as $$
  select app_private.active(p.host) and (p.direct_peer is null or (app_private.active(p.direct_peer)
    and not app_private.discovery_blocked(p.host,p.direct_peer))) and not exists(select 1 from unnest(app_private.v7_members(p.id)) a
    where app_private.active(a) is distinct from true or (a<>uid and app_private.discovery_blocked(uid,a)))
    and not exists(select 1 from unnest(app_private.v7_members(p.id)) a
      cross join unnest(app_private.v7_members(p.id)) b where a<b and app_private.discovery_blocked(a,b))
$$;

create or replace function app_private.v7_card(uid uuid,p app_private.v7_proposals) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('id',p.id,'activity',p.activity,'activityLabel',a.label,'purpose',p.purpose,
    'status',case when not safety.ok and app_private.v7_status(p) in ('PROPOSED','CONSENT_PENDING','CONFIRMED')
      then 'INVALIDATED' else app_private.v7_status(p) end,
    'direct',p.direct_peer is not null,'myStatus',mine.status,'host',p.host=uid,'version',p.version,'now',app_private.clock(),
    'peerName',case when safety.ok and p.direct_peer is not null and mine.status in ('INVITED','JOINED') then
      (select nickname from public.profiles where user_id=case when p.host=uid then p.direct_peer else p.host end) end,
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
      and (p.direct_peer is null or app_private.v7_status(p)='CONFIRMED') and mine.status='JOINED',false))
  from app_private.v7_venues v join app_private.intent_activities a on a.id=p.activity cross join public.app_config c
  cross join lateral (select app_private.v7_safe_roster(uid,p) as ok) safety
  left join app_private.v7_participants mine on mine.proposal_id=p.id and mine.user_id=uid
  left join app_private.v7_mock_deposits dep on dep.proposal_id=p.id and dep.user_id=uid and dep.version=p.version
  where v.id=p.venue and (mine.user_id is not null or app_private.v7_can_join(uid,p))
$$;

create or replace function app_private.v7_checkin(uid uuid,p app_private.v7_proposals,action text,body jsonb) returns jsonb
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
  perform app_private.event(uid,case when p.direct_peer is null then 'v7_checkin_completed' else 'v82_direct_checkin' end,p.id);
  if p.verified_at is null and (select count(*) from app_private.v7_participants
    where proposal_id=p.id and consent_version=p.version and checked_at between t-make_interval(mins=>c.overlap_minutes) and t)>=(case when p.direct_peer is not null then 2 else c.checkin_min end)
  then
    update app_private.v7_proposals set verified_at=t where id=p.id;
    perform app_private.event(uid,case when p.direct_peer is null then 'v7_meeting_verified' else 'v82_direct_verified' end,p.id);
  end if;
  return jsonb_build_object('status','CHECKED_IN');
end $$;

create or replace function public.v7_proposal(action text,body jsonb default '{}') returns jsonb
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
    if coalesce(body->'direct'='true'::jsonb,false) then
      if cardinality(candidates)<>1 or jsonb_array_length(body->'people')<>1 or (body->>'open')::boolean
        or body->'agreed' is distinct from 'true'::jsonb then
        raise exception '1:1 약속은 지정한 한 사람에게만 보낼 수 있어요.';
      end if;
      p.direct_peer:=candidates[1];
      if exists(select 1 from app_private.v7_proposals q where q.host=uid and q.direct_peer=p.direct_peer
        and (q.created_at>t-cfg.direct_pair_cooldown or app_private.v7_status(q) in ('PROPOSED','CONSENT_PENDING'))) then
        raise exception '같은 사람에게는 하루가 지나고 진행 중인 제안이 끝난 뒤 다시 제안할 수 있어요.';
      end if;
    elsif uid=any(candidates) or (not (body->>'open')::boolean and cardinality(candidates)<cfg.min_people-1) then
      raise exception '첫 만남은 3명 이상이에요. 친구를 더 고르거나 공개 모집을 열어 주세요.';
    end if;
    p.id:=gen_random_uuid(); p.host:=uid; p.version:=1; p.status:='PROPOSED'; p.created_at:=t;
    p.min_people:=cfg.min_people; p.max_people:=cfg.max_people; p.request_id:=(body->>'requestId')::uuid;
    p.deposit_amount:=case when app_private.mock() then cfg.mock_deposit_amount else 0 end;
    if p.direct_peer is not null then p.min_people:=2; p.max_people:=2; p.deposit_amount:=0; end if;
    p.open:=(body->>'open')::boolean; p.activity:=body->>'activity'; p.purpose:=body->>'purpose';
    p.story_id:=(body->>'story')::uuid; p.story_target:=(body->>'storyPerson')::uuid;
    if p.request_id is null or (p.story_id is not null and not coalesce(p.story_target=any(candidates),false))
      or (p.story_id is null and p.story_target is not null) then raise exception '제안의 참여 조건을 확인해 주세요.'; end if;
    p:=app_private.v7_terms(p,body);
    if app_private.v7_compatible(p,array_prepend(uid,candidates),true) is distinct from true then
      raise exception '현재 조건으로 함께 제안할 수 없어요. 사람이나 일정을 다시 골라 주세요.';
    end if;
    insert into app_private.v7_proposals select p.*;
    insert into app_private.v7_participants(proposal_id,user_id,status,consent_version)
      values(p.id,uid,'JOINED',case when p.direct_peer is not null then p.version end);
    insert into app_private.v7_participants(proposal_id,user_id,status)
      select p.id,person,'INVITED' from unnest(candidates) person;
    insert into public.notifications(user_id,title,body,path,created_at)
      select person,'새 만남 제안','약속 탭에서 확인해 주세요.','/meeting-proposal/'||p.id,t from unnest(candidates) person;
    perform app_private.event(uid,case when p.direct_peer is null then 'v7_proposal_created' else 'v82_direct_created' end,p.id);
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

  if p.direct_peer is not null and action in ('accept','edit','withdraw','freeze','join','consent','mock_deposit') then
    if action='accept' and uid=p.direct_peer and mine='INVITED' and current_status='PROPOSED'
      and (body->'agreed')='true'::jsonb then
      if not app_private.v7_compatible(p,array[p.host,p.direct_peer]) then
        raise exception '현재 조건으로 약속을 확정할 수 없어요.';
      end if;
      update app_private.v7_participants set status='JOINED',consent_version=p.version where proposal_id=p.id and user_id=uid;
      update app_private.v7_proposals set status='CONFIRMED' where id=p.id;
      perform app_private.event(uid,'v82_direct_accepted',p.id);
    elsif action='withdraw' and uid=p.direct_peer and mine in ('INVITED','JOINED') and t<p.starts_at then
      update app_private.v7_participants set status='WITHDRAWN',consent_version=null where proposal_id=p.id and user_id=uid;
      update app_private.v7_proposals set status='CANCELLED' where id=p.id;
      perform app_private.event(uid,'v82_direct_declined',p.id);
    elsif action='edit' and uid=p.host and t<p.starts_at and current_status in ('PROPOSED','CONFIRMED')
      and (body->'agreed')='true'::jsonb and not exists(select 1 from app_private.v7_participants
        where proposal_id=p.id and checked_at is not null) then
      p:=app_private.v7_terms(p,body);
      if not app_private.v7_compatible(p,array[p.host,p.direct_peer]) then
        raise exception '변경된 조건이 참여 조건과 맞지 않아요.';
      end if;
      update app_private.v7_proposals set venue=p.venue,starts_at=p.starts_at,ends_at=p.ends_at,budget=p.budget,
        expires_at=p.expires_at,version=p.version+1,status='PROPOSED' where id=p.id;
      update app_private.v7_participants set status=case when user_id=p.host then 'JOINED' else 'INVITED' end,
        consent_version=case when user_id=p.host then p.version+1 end where proposal_id=p.id;
      insert into public.notifications(user_id,title,body,path,created_at) values(p.direct_peer,'1:1 약속 조건 변경',
        '새 조건에 동의하면 약속이 확정돼요.','/meeting-proposal/'||p.id,t);
    else
      raise exception '1:1 제안의 조건과 응답 상태를 확인해 주세요.';
    end if;
  elsif action='send' then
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

-- Verified pairs can use the existing friend flow. Group formation keeps the three-person rule.
alter function public.v7_relationship(text,jsonb) set schema app_private;
revoke all on function app_private.v7_relationship(text,jsonb) from public,anon,authenticated;
create function public.v7_relationship(action text,body jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  if action in ('group','group_interest') and exists (select 1 from app_private.v7_proposals p
    where p.id=(body->>'id')::uuid and p.direct_peer is not null) then return null; end if;
  return app_private.v7_relationship(action,body);
exception when data_exception then raise exception '관계 요청을 확인해 주세요.';
end $$;
revoke all on function public.v7_relationship(text,jsonb) from public,anon,authenticated;
grant execute on function public.v7_relationship(text,jsonb) to authenticated;
