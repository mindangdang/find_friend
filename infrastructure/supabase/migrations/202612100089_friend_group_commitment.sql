-- Existing friend activities keep their original terms. New activities use the V7
-- appointment, individual mock hold, check-in challenge and cancellation refund.
alter table app_private.friend_group_activities add column deposit_required boolean not null default false;
alter table app_private.friend_group_activities alter column deposit_required set default true;

-- Retain the originating ID in the payment record if a room is later removed.
alter table app_private.v7_proposals add column friend_activity uuid unique;
alter table app_private.v7_proposals drop constraint v7_proposal_roster;
alter table app_private.v7_proposals add constraint v7_proposal_roster check (
  (friend_activity is null and (
    (direct_peer is null and min_people between 3 and 4 and max_people between min_people and 4)
    or (direct_peer is not null and direct_peer is distinct from host and min_people=2 and max_people=2
      and not open and deposit_amount=0 and story_id is null)))
  or (friend_activity=id and direct_peer is null and not open and story_id is null
    and min_people between 2 and 6 and max_people between min_people and 6 and deposit_amount=5000)
);
alter table app_private.v7_mock_deposits
  add column review_requested_at timestamptz,
  add column review_reason text check(length(review_reason) between 1 and 500),
  add column reviewed_at timestamptz,
  add column reviewed_by uuid references auth.users on delete set null,
  add column review_result text check(review_result in ('REFUND','CONFIRMED_ATTENDANCE','REJECTED'));

create index friend_commitment_deadline on app_private.v7_proposals(expires_at)
  where friend_activity is not null and status in ('CONSENT_PENDING','CONFIRMED');

-- Use the same GPS checks for both kinds of appointments. A friend activity organizer
-- can withdraw without invalidating the remaining paid participants.
alter function app_private.v7_safe_roster(uuid,app_private.v7_proposals) rename to v7_safe_roster_before_friend_commitment;
create function app_private.v7_safe_roster(who uuid,p app_private.v7_proposals) returns boolean
language sql stable set search_path='' as $$
  select case when p.friend_activity is null then app_private.v7_safe_roster_before_friend_commitment(who,p)
    else not exists(
      select 1 from app_private.v7_participants m
      left join app_private.friend_group_activities activity on activity.id=p.friend_activity
      where m.proposal_id=p.id and m.status='JOINED' and (
        activity.id is null or not app_private.friend_room(m.user_id,activity.room)
        or (m.user_id<>who and app_private.discovery_blocked(who,m.user_id)))
    ) and not exists(
      select 1 from app_private.v7_participants a join app_private.v7_participants b
        on b.proposal_id=a.proposal_id and a.user_id<b.user_id
      where a.proposal_id=p.id and a.status='JOINED' and b.status='JOINED'
        and app_private.discovery_blocked(a.user_id,b.user_id)
    ) end
$$;

create function app_private.friend_commitment_available(who uuid,p app_private.v7_proposals) returns boolean
language sql stable set search_path='' as $$
  select app_private.active(who) and not app_private.v7_conflict(who,p.starts_at,p.ends_at,p.id)
    and not exists(select 1 from app_private.experience_members m join app_private.experience_sessions s on s.cohort=m.cohort
      where m.uid=who and m.state='CONFIRMED' and s.starts_at<p.ends_at and s.ends_at>p.starts_at)
$$;

create function app_private.friend_commitment_open(who uuid,a app_private.friend_group_activities,selected int,
  venue_id text,roster uuid[],required_minimum int) returns void
language plpgsql set search_path='' as $$
declare p app_private.v7_proposals; t timestamptz:=app_private.clock(); person uuid;
begin
  perform app_private.lock_state();
  if not a.deposit_required or a.state<>'VOTING' or not coalesce(who=any(roster),false)
    or not coalesce(required_minimum between 2 and 6 and cardinality(roster) between required_minimum and 6,false)
    or (select count(distinct uid) from unnest(roster) as v(uid))<>cardinality(roster)
    or exists(select 1 from unnest(roster) as v(uid) where not app_private.friend_activity_visible(a,v.uid)
      or not app_private.friend_intro_complete(v.uid,a.room)
      or not exists(select 1 from app_private.friend_group_ballots b where (b.activity,b.uid)=(a.id,v.uid) and selected=any(b.choices)))
    or exists(select 1 from unnest(roster) x cross join unnest(roster) y where x<y and not app_private.friend_room_pair(x,y,a.room))
  then raise exception '선택한 일정과 참가 인원을 확인해 주세요.'; end if;
  select * into p from app_private.v7_proposals where friend_activity=a.id;
  if found then
    if p.host=who and p.venue=venue_id and p.starts_at=a.options[selected] and p.min_people=required_minimum
      and p.status in ('CONSENT_PENDING','CONFIRMED') then return; end if;
    raise exception '이미 이 활동의 시간과 장소를 선택했어요.';
  end if;
  if not exists(select 1 from app_private.v7_venues v where v.enabled and v.id=venue_id) then
    raise exception '체크인할 수 있는 공개 장소를 골라 주세요.';
  end if;

  p.starts_at:=a.options[selected];
  p.ends_at:=p.starts_at+make_interval(mins=>a.minutes);
  if p.starts_at is null or p.starts_at<t+interval '15 minutes' then raise exception '15분 이후 일정을 골라 주세요.'; end if;
  if exists(select 1 from unnest(roster) as v(uid) where not app_private.friend_commitment_available(v.uid,p)) then
    raise exception '이미 확정한 일정과 겹치는 사람이 있어요. 다른 시간을 골라 주세요.';
  end if;
  insert into app_private.v7_proposals(id,host,activity,purpose,venue,starts_at,ends_at,budget,
    deposit_amount,min_people,max_people,open,request_id,status,created_at,expires_at,friend_activity)
    values(a.id,who,coalesce((select c.id from app_private.intent_activities c
      where c.active and (c.id=to_jsonb(a)->>'system_template' or c.label=a.title) order by c.id limit 1),'meet'),
      'friend',venue_id,p.starts_at,p.ends_at,a.budget,5000,required_minimum,cardinality(roster),
      false,gen_random_uuid(),'CONSENT_PENDING',t,least(t+interval '72 hours',p.starts_at-interval '5 minutes'),a.id);
  insert into app_private.v7_participants(proposal_id,user_id,status)
    select a.id,uid,'INVITED' from unnest(roster) as v(uid);
  update app_private.friend_group_activities set chosen=selected where id=a.id;
  foreach person in array roster loop
    perform app_private.notice(person,'시간과 장소를 골랐어요','일정과 장소를 확인하고 내 참가를 확정해 주세요.','/my-group?activity='||a.id);
  end loop;
  perform app_private.event(who,'friend_group_commitment_opened',a.id);
end $$;

create function app_private.friend_commitment_cancel(pid uuid) returns void
language plpgsql set search_path='' as $$
declare member_id uuid;
begin
  update app_private.v7_proposals set status='CANCELLED' where id=pid and friend_activity=id
    and status in ('CONSENT_PENDING','CONFIRMED');
  if not found then return; end if;
  -- The existing V7 cancellation trigger refunds all outstanding holds atomically.
  update app_private.friend_group_activities set state='CANCELLED' where id=pid;
  update app_private.friend_group_ballots set confirmed=false where activity=pid and confirmed;
  delete from app_private.v7_checkin_challenges where proposal_id=pid;
  for member_id in select user_id from app_private.v7_participants where proposal_id=pid and status<>'WITHDRAWN' loop
    perform app_private.notice(member_id,'친구 그룹 활동이 취소됐어요','내 참가 상태와 반환 기록을 확인해 주세요.','/my-group?activity='||pid);
  end loop;
  perform app_private.event(null,'friend_group_commitment_cancelled',pid);
end $$;

create function app_private.friend_commitment_tick() returns void
language plpgsql set search_path='' as $$
declare p app_private.v7_proposals; t timestamptz:=app_private.clock();
begin
  perform app_private.lock_state();
  for p in select * from app_private.v7_proposals where friend_activity is not null and status='CONSENT_PENDING'
    and expires_at<=t order by expires_at limit 100 loop
    perform app_private.friend_commitment_cancel(p.id);
  end loop;
  for p in select appointment.* from app_private.v7_proposals appointment
    where appointment.friend_activity is not null and appointment.status='CONFIRMED'
    and appointment.expires_at<=t and exists(select 1 from app_private.v7_participants m
      where m.proposal_id=appointment.id and m.status='INVITED') order by appointment.expires_at limit 100 loop
    update app_private.v7_participants set status='WITHDRAWN'
      where proposal_id=p.id and status='INVITED';
  end loop;
  for p in select appointment.* from app_private.v7_proposals appointment
    where appointment.friend_activity is not null and appointment.status='CONFIRMED' and t<appointment.starts_at
    and not exists(select 1 from app_private.v7_participants m where m.proposal_id=appointment.id and m.consent_version=appointment.version
      and m.status='JOINED' and m.checked_at is not null)
    and exists(select 1 from app_private.v7_participants m where m.proposal_id=appointment.id and m.status='JOINED'
      and not app_private.v7_safe_roster(m.user_id,appointment)) limit 100 loop
    perform app_private.friend_commitment_cancel(p.id);
  end loop;

  insert into public.notifications(user_id,title,body,path,created_at)
  select m.user_id,due.title,due.body,'/my-group?activity='||appointment.id,t
  from app_private.v7_proposals appointment
  join app_private.v7_participants m on m.proposal_id=appointment.id
  cross join public.app_config c
  cross join lateral (
    select '모의 보증금 예치가 곧 마감돼요' title,'일정과 장소를 확인하고 내 참가를 확정해 주세요.' body
    where m.status='INVITED' and t<appointment.expires_at and appointment.expires_at<=t+interval '6 hours'
    union all
    select '친구 그룹 활동에 체크인할 수 있어요','장소에 도착하면 활동 상세에서 GPS 체크인을 해 주세요.'
    where appointment.status='CONFIRMED' and m.status='JOINED' and m.checked_at is null
      and t between appointment.starts_at-make_interval(mins=>c.checkin_before) and appointment.starts_at+make_interval(mins=>c.checkin_after)
  ) due
  where appointment.friend_activity is not null and appointment.status in ('CONSENT_PENDING','CONFIRMED')
    and app_private.active(m.user_id) and app_private.v7_safe_roster(m.user_id,appointment)
    and not exists(select 1 from public.notifications n where n.user_id=m.user_id and n.title=due.title
      and n.path='/my-group?activity='||appointment.id)
  order by appointment.starts_at,m.user_id,due.title limit 200;
end $$;

create function app_private.friend_commitment_view(who uuid,p app_private.v7_proposals) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('venue', case when safe.ok and mine.status<>'WITHDRAWN' then v.label end,
    'address', case when safe.ok and mine.status<>'WITHDRAWN' then v.address end,
    'status', app_private.v7_status(p), 'startsAt',p.starts_at,'deadline',p.expires_at,
    'minimum',p.min_people,'funded',case when p.status='CANCELLED' then 0 else cardinality(app_private.v7_members(p.id)) end,
    'amount',p.deposit_amount,'mock',app_private.mock(),'version',p.version, 'eligible',coalesce(mine.status='INVITED',false),
    'canCancel',coalesce(p.host=who and mine.status<>'WITHDRAWN' and safe.ok and app_private.clock()<p.starts_at
      and app_private.v7_status(p) in ('CONSENT_PENDING','CONFIRMED'),false),
    'canWithdraw',coalesce(mine.status in ('INVITED','JOINED') and app_private.clock()<p.starts_at
      and app_private.v7_status(p) in ('CONSENT_PENDING','CONFIRMED'),false),
    'canCheckIn',coalesce(app_private.mock() and v.enabled and safe.ok and dep.refunded_at is null
      and dep.held_at is not null and dep.amount=p.deposit_amount and (app_private.v7_card(who,p)->'canCheckIn')='true'::jsonb,false),
    'canDeposit',coalesce(app_private.mock() and mine.status='INVITED' and safe.ok
      and p.status in ('CONSENT_PENDING','CONFIRMED') and app_private.clock()<p.expires_at,false),
    'checkInOpens',p.starts_at-make_interval(mins=>c.checkin_before),
    'checkInCloses',p.starts_at+make_interval(mins=>c.checkin_after),
    'deposit', case when dep.held_at is null then null when dep.refunded_at is not null then 'REFUNDED'
      when p.status='CONFIRMED' and dep.review_result='REJECTED' and dep.review_requested_at<=dep.reviewed_at then 'UNDER_REVIEW'
      when p.status='CONFIRMED' and (app_private.clock()>p.starts_at+make_interval(mins=>c.checkin_after) or not safe.ok) then 'UNDER_REVIEW'
      when app_private.v7_status(p)='EXPIRED' then 'REFUND_PENDING'
      else 'HELD' end,
    'canDispute',coalesce(app_private.mock() and dep.refunded_at is null and dep.held_at is not null
      and dep.review_requested_at is null and p.status='CONFIRMED'
      and (app_private.clock()>p.starts_at+make_interval(mins=>c.checkin_after) or not safe.ok),false),
    'attendance',case when mine.checked_at is not null then 'GPS'
      when dep.review_result='CONFIRMED_ATTENDANCE' then 'OPERATOR' else null end,
    'review',case when dep.review_requested_at is not null and (dep.reviewed_at is null or dep.review_requested_at>dep.reviewed_at) then 'OPEN'
      when dep.reviewed_at is not null then dep.review_result else null end)
  from app_private.v7_venues v cross join public.app_config c
  left join app_private.v7_participants mine on (mine.proposal_id,mine.user_id)=(p.id,who)
  left join app_private.v7_mock_deposits dep on (dep.proposal_id,dep.user_id,dep.version)=(p.id,who,p.version)
  left join app_private.friend_group_activities activity on activity.id=p.friend_activity
  cross join lateral (select activity.id is not null and app_private.friend_activity_visible(activity,who)
    and app_private.friend_intro_complete(who,activity.room) and app_private.v7_safe_roster(who,p) ok) safe
  where v.id=p.venue
$$;

create function public.friend_commitment(action text,body jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare who uuid:=auth.uid(); aid uuid; gid uuid; a app_private.friend_group_activities;
  p app_private.v7_proposals; mine app_private.v7_participants; dep app_private.v7_mock_deposits;
  t timestamptz:=app_private.clock(); result jsonb; participant uuid; subject uuid; funded int; paid uuid[];
  reason_text text;
begin
  if not coalesce(app_private.active(who),false) then raise exception '가입 및 인증을 완료해 주세요.'; end if;
  if jsonb_typeof(body) is distinct from 'object' or length(body::text)>2000 then
    raise exception '활동 정보를 확인해 주세요.';
  end if;
  if action='venues' then
    gid:=(body->>'room')::uuid;
    if not app_private.friend_room(who,gid) or not app_private.friend_intro_complete(who,gid) then
      raise exception '내 친구 그룹에서 장소를 골라 주세요.';
    end if;
    return (select coalesce(jsonb_agg(jsonb_build_object('id',v.id,'label',v.label,'area',v.area,'address',v.address)
      order by v.area,v.label,v.id),'[]') from app_private.v7_venues v where v.enabled);
  end if;
  if action='review_queue' then
    if not app_private.is_admin(who) then raise exception '관리자 권한이 필요해요.'; end if;
    return (select coalesce(jsonb_agg(jsonb_build_object('activity',q.proposal_id,'person',q.user_id,
      'reviewReason',q.review_reason,'requestedAt',q.review_requested_at,'startsAt',q.starts_at,
      'title',q.title,'name',q.name)
      order by q.review_requested_at nulls last,q.starts_at,q.user_id),'[]') from (
      select d.proposal_id,d.user_id,d.review_reason,d.review_requested_at,appointment.starts_at,
        coalesce(activity.title,'친구 그룹 활동') title,coalesce(u.nickname,'참가자') name
      from app_private.v7_mock_deposits d
      join app_private.v7_proposals appointment on (appointment.id,appointment.version)=(d.proposal_id,d.version)
      left join app_private.friend_group_activities activity on activity.id=appointment.friend_activity
      left join public.profiles u on u.user_id=d.user_id cross join public.app_config c
      where appointment.friend_activity is not null and appointment.status='CONFIRMED' and d.refunded_at is null
        and (d.reviewed_at is null or d.review_requested_at>d.reviewed_at)
        and t>appointment.starts_at+make_interval(mins=>c.checkin_after)
      order by d.review_requested_at nulls last,appointment.starts_at,d.user_id limit 100) q);
  end if;
  aid:=(body->>'id')::uuid;
  if action is null or action not in ('status','deposit','withdraw','cancel','challenge','checkin','dispute','review') then
    raise exception '약속 작업을 확인해 주세요.';
  end if;
  if action<>'status' then
    perform app_private.lock_state();
    perform app_private.limit_action(who,'friend_commitment_'||action,case when action in ('challenge','checkin') then 8 else 40 end);
  end if;
  if action='review' and (not app_private.is_admin(who) or not app_private.mock()) then raise exception '관리자 권한이 필요해요.'; end if;
  select * into a from app_private.friend_group_activities where id=aid;
  select * into p from app_private.v7_proposals where id=aid and friend_activity=id;
  if p.id is null then return null; end if;
  select * into mine from app_private.v7_participants where (proposal_id,user_id)=(aid,who);
  if action='review' then
    subject:=(body->>'person')::uuid;
    if body->>'decision' not in ('REFUND','CONFIRMED_ATTENDANCE','REJECTED')
      or body->>'decision' is null or p.status<>'CONFIRMED' or t<=(select p.starts_at+make_interval(mins=>checkin_after) from public.app_config)
    then raise exception '심사 대기 중인 참가와 운영자 결정을 확인해 주세요.'; end if;
    update app_private.v7_mock_deposits set reviewed_at=t,reviewed_by=who,review_result=body->>'decision',
      refunded_at=case when body->>'decision' in ('REFUND','CONFIRMED_ATTENDANCE') then t else refunded_at end
    where (proposal_id,user_id,version)=(aid,subject,p.version) and refunded_at is null
      and (reviewed_at is null or (review_result='REJECTED' and review_requested_at>reviewed_at));
    if found then
      if body->>'decision'='CONFIRMED_ATTENDANCE' then
        perform app_private.friend_points_record(subject,'attended','attended:'||aid,aid,a.room);
      end if;
      perform app_private.event(who,'friend_group_attendance_reviewed',aid);
      perform app_private.notice(subject,'참석 심사가 처리됐어요','활동에서 내 참석 및 보증금 결과를 확인해 주세요.','/my-group?activity='||aid);
    end if;
    return 'true';
  end if;
  if action='status' then
    if mine.user_id is null and not (a.id is not null and app_private.friend_activity_visible(a,who) and app_private.friend_intro_complete(who,a.room))
    then return null; end if;
    return app_private.friend_commitment_view(who,p);
  end if;
  if mine.user_id is null then raise exception '이 약속에 선택된 참가자만 이용할 수 있어요.'; end if;
  if (body->>'version')::int is distinct from p.version then raise exception '최신 약속을 다시 확인해 주세요.'; end if;
  select * into dep from app_private.v7_mock_deposits where (proposal_id,user_id,version)=(aid,who,p.version);

  if p.status='CONSENT_PENDING' and p.expires_at<=t then
    perform app_private.friend_commitment_cancel(aid);
    select * into p from app_private.v7_proposals where id=aid;
    return app_private.friend_commitment_view(who,p);
  end if;

  if action='deposit' then
    if not app_private.mock() then raise exception '이 환경에는 실제 보증금 결제 수단이 연결되지 않았어요.'; end if;
    if jsonb_typeof(body->'amount') is distinct from 'number' or body->'amount' is distinct from to_jsonb(p.deposit_amount)
      or body->'agreed' is distinct from 'true'::jsonb then raise exception '5,000원 모의 보증금과 참가 동의를 확인해 주세요.'; end if;
    if mine.status='JOINED' and dep.held_at is not null then return app_private.friend_commitment_view(who,p); end if;
    if mine.status<>'INVITED' or p.status not in ('CONSENT_PENDING','CONFIRMED') or p.expires_at<=t
      or a.id is null or not app_private.friend_activity_visible(a,who) or not app_private.friend_intro_complete(who,a.room)
      or not app_private.friend_commitment_available(who,p) or not app_private.v7_safe_roster(who,p)
      then raise exception '참가할 수 있는 시간과 약속 상태를 다시 확인해 주세요.'; end if;
    paid:=array_append(app_private.v7_members(p.id),who);
    if p.status='CONSENT_PENDING' and cardinality(paid)>=p.min_people and exists(select 1 from unnest(paid) as v(uid)
      where not app_private.friend_commitment_available(v.uid,p) or not app_private.friend_activity_visible(a,v.uid))
      then raise exception '이미 확정한 일정과 겹치거나 참가 조건이 바뀌었어요. 약속 조건을 확인해 주세요.'; end if;

    insert into app_private.v7_mock_deposits(proposal_id,user_id,version,amount,held_at)
      values(aid,who,p.version,p.deposit_amount,t);
    update app_private.v7_participants set status='JOINED',consent_version=p.version where (proposal_id,user_id)=(aid,who);
    perform app_private.event(who,'friend_group_mock_deposit_held',aid);
    if p.status='CONSENT_PENDING' and cardinality(paid)>=p.min_people then
      update app_private.v7_proposals set status='CONFIRMED' where id=aid;
      update app_private.friend_group_activities set state='CONFIRMED' where id=aid;
      perform app_private.event(who,'friend_group_activity_confirmed',aid);
      foreach participant in array paid loop
        perform app_private.notice(participant,'친구 그룹 활동이 확정됐어요','약속 시간과 체크인 가능한 시간을 확인해 주세요.','/my-group?activity='||aid);
      end loop;
    elsif p.status='CONFIRMED' then
      paid:=array[who];
    else
      paid:='{}';
    end if;
    foreach participant in array paid loop
      update app_private.friend_group_ballots set confirmed=true where (activity,uid)=(aid,participant);
      perform app_private.friend_points_record(participant,'confirmed','confirmed:'||aid,aid,a.room);
    end loop;
  elsif action='withdraw' then
    if mine.status='WITHDRAWN' then return app_private.friend_commitment_view(who,p); end if;
    if p.status not in ('CONSENT_PENDING','CONFIRMED') or t>=p.starts_at or mine.checked_at is not null
      then raise exception '지금은 참가를 철회할 수 없어요.'; end if;
    if p.status='CONFIRMED' and mine.status='JOINED' and cardinality(app_private.v7_members(aid))<=p.min_people
      and exists(select 1 from app_private.v7_participants where proposal_id=aid and checked_at is not null)
      then raise exception '이미 체크인한 참가자가 있어요. 운영자에게 철회를 요청해 주세요.'; end if;
    update app_private.v7_participants set status='WITHDRAWN',consent_version=null where (proposal_id,user_id)=(aid,who);
    update app_private.v7_mock_deposits set refunded_at=t where (proposal_id,user_id,version)=(aid,who,p.version)
      and refunded_at is null;
    update app_private.friend_group_ballots set confirmed=false where (activity,uid)=(aid,who);
    funded:=cardinality(app_private.v7_members(p.id));
    if (p.status='CONFIRMED' and funded<p.min_people) or (select count(*) from app_private.v7_participants
      where proposal_id=aid and status<>'WITHDRAWN')<p.min_people then
      perform app_private.friend_commitment_cancel(aid);
    end if;
  elsif action='cancel' and p.host=who and mine.status<>'WITHDRAWN' then
    if p.status='CANCELLED' then return app_private.friend_commitment_view(who,p); end if;
    if a.id is null or not app_private.friend_activity_visible(a,who) or t>=p.starts_at or exists(select 1 from app_private.v7_participants where proposal_id=aid and checked_at is not null)
      then raise exception '체크인이 시작된 약속을 취소하려면 지원이 필요해요.'; end if;
    perform app_private.friend_commitment_cancel(aid);
  elsif action in ('challenge','checkin') then
    if mine.checked_at is not null then return jsonb_build_object('status','CHECKED_IN'); end if;
    if not app_private.mock() or dep.amount is distinct from p.deposit_amount or dep.refunded_at is not null
      or not exists(select 1 from app_private.v7_venues where id=p.venue and enabled)
      or a.id is null or not app_private.friend_activity_visible(a,who) or not app_private.friend_intro_complete(who,a.room)
      or mine.status<>'JOINED' or mine.consent_version is distinct from p.version then
      raise exception '예치가 완료된 참가자만 체크인할 수 있어요.';
    end if;
    result:=app_private.v7_checkin(who,p,action,body);
    if result->>'status'='CHECKED_IN' then
      perform app_private.friend_points_record(who,'attended','attended:'||aid,aid,a.room);
      perform app_private.event(who,'friend_group_gps_confirmed',aid);
      perform app_private.notice(who,'모의 보증금을 반환했어요','GPS 참석 확인과 모의 반환 기록을 확인해 주세요.','/my-group?activity='||aid);
      update app_private.v7_proposals set verified_at=t where id=aid and verified_at is null
        and (select count(*) from app_private.v7_participants m cross join public.app_config c
          where m.proposal_id=aid and m.status='JOINED' and m.consent_version=p.version
            and m.checked_at between t-make_interval(mins=>c.overlap_minutes) and t)>=p.min_people;
    end if;
    return result;
  elsif action='dispute' then
    reason_text:=btrim(body->>'reason');
    if length(coalesce(reason_text,'')) not between 1 and 500 or dep.held_at is null or dep.refunded_at is not null
      or (app_private.friend_commitment_view(who,p)->>'deposit') is distinct from 'UNDER_REVIEW'
      then raise exception '심사 중인 보증금과 이의제기 사유를 확인해 주세요.'; end if;
    update app_private.v7_mock_deposits set review_requested_at=t,review_reason=reason_text
      where (proposal_id,user_id,version)=(aid,who,p.version) and review_requested_at is null;
    if found then perform app_private.event(who,'friend_group_attendance_disputed',aid); end if;
  else
    raise exception '현재 약속 상태를 다시 확인해 주세요.';
  end if;
  select * into p from app_private.v7_proposals where id=aid;
  return app_private.friend_commitment_view(who,p);
exception when data_exception or not_null_violation or check_violation then
  raise exception '시간, 장소 및 참가 상태를 확인해 주세요.';
end $$;
-- Leave the existing V7 controller responsible for ordinary appointments.
-- Group-specific appointments use a separate RPC and are excluded from its list and write paths.
alter function public.v7_proposal(text,jsonb) set schema app_private;
alter function app_private.v7_proposal(text,jsonb) rename to v7_proposal_before_friend_commitment;
revoke all on function app_private.v7_proposal_before_friend_commitment(text,jsonb) from public,anon,authenticated;
create function public.v7_proposal(action text,body jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare who uuid:=auth.uid(); pid uuid:=(body->>'id')::uuid;
begin
  if action='list' then
    if not coalesce(app_private.active(who),false) then raise exception '가입 및 인증을 완료해 주세요.'; end if;
    if length(body::text)>2000 then raise exception '요청을 확인해 주세요.'; end if;
    perform app_private.limit_action(who,'v7_proposal_list',100);
    return (select coalesce(jsonb_agg(q.card order by q.starts_at desc,q.id),'[]') from (
      select p.id,p.starts_at,app_private.v7_card(who,p) card from app_private.v7_participants r
      join app_private.v7_proposals p on p.id=r.proposal_id where r.user_id=who and p.friend_activity is null
      order by p.starts_at desc,p.id limit 60) q);
  end if;
  if action not in ('search','create') and exists(
    select 1 from app_private.v7_proposals where id=pid and friend_activity is not null
  ) then return null; end if;
  return app_private.v7_proposal_before_friend_commitment(action,body);
exception when data_exception then raise exception '약속 요청을 확인한 뒤 다시 시도해 주세요.';
end $$;
revoke all on function public.v7_proposal(text,jsonb) from public,anon,authenticated;
grant execute on function public.v7_proposal(text,jsonb) to authenticated;

create or replace function public.v7_relationship(action text,body jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  if action in ('group','group_interest') and exists (select 1 from app_private.v7_proposals p
    where p.id=(body->>'id')::uuid and (p.direct_peer is not null or p.friend_activity is not null)) then return null; end if;
  return app_private.v7_relationship(action,body);
exception when data_exception then raise exception '관계 요청을 확인해 주세요.';
end $$;
revoke all on function public.v7_relationship(text,jsonb) from public,anon,authenticated;
grant execute on function public.v7_relationship(text,jsonb) to authenticated;

revoke all on function app_private.v7_safe_roster(uuid,app_private.v7_proposals),
  app_private.friend_commitment_available(uuid,app_private.v7_proposals),
  app_private.friend_commitment_open(uuid,app_private.friend_group_activities,int,text,uuid[],int),
  app_private.friend_commitment_cancel(uuid),app_private.friend_commitment_tick(),
  app_private.friend_commitment_view(uuid,app_private.v7_proposals),
  public.friend_commitment(text,jsonb) from public,anon,authenticated;
grant execute on function public.friend_commitment(text,jsonb) to authenticated;
select cron.schedule('dongne-friend-group-commitments','*/5 * * * *','select app_private.friend_commitment_tick()');
