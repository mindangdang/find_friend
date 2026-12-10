-- Expose one payment/attendance view to both group and direct appointments.
create function app_private.v12_activity_payment(who uuid,p app_private.v7_proposals) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('venue',case when a.safe and m.status<>'WITHDRAWN' then v.label end,
    'address',case when a.safe and m.status<>'WITHDRAWN' then v.address end,
    'status',app_private.v7_status(p),'startsAt',p.starts_at,'deadline',p.expires_at,
    'minimum',p.min_people,'funded',(select count(*) from app_private.v12_payments k
      join app_private.v7_participants f on (f.proposal_id,f.user_id,f.consent_version)=(k.proposal,k.person,k.version)
      where (k.proposal,k.version)=(p.id,p.version) and k.paid_at is not null and f.status='JOINED'),
    'amount',p.deposit_amount,'mock',false,'version',p.version,'eligible',coalesce(m.status='INVITED',false),
    'canCancel',coalesce(p.host=who and m.status<>'WITHDRAWN' and a.safe and app_private.clock()<p.starts_at
      and app_private.v7_status(p) in ('CONSENT_PENDING','CONFIRMED'),false),
    'canWithdraw',coalesce(m.status in ('INVITED','JOINED') and m.checked_at is null
      and app_private.clock()<p.starts_at and app_private.v7_status(p) in ('CONSENT_PENDING','CONFIRMED'),false),
    'canDeposit',coalesce(app_private.v12_allowed(who,'payment') and m.status='INVITED' and a.safe
      and p.status in ('CONSENT_PENDING','CONFIRMED') and app_private.clock()<p.expires_at and d.refund_reason is null
      and (d.id is null or d.state in ('PAYMENT_PENDING','PAYMENT_FAILED')),false),
    'canCheckIn',coalesce(d.state='HELD' and a.safe and (app_private.v7_card(who,p)->'canCheckIn')='true'::jsonb,false),
    'checkInOpens',p.starts_at-make_interval(mins=>c.checkin_before),'checkInCloses',p.starts_at+make_interval(mins=>c.checkin_after),
    'deposit',case when d.state='HELD' and a.review_open then 'UNDER_REVIEW'
      when d.refund_reason is not null and d.state in ('PAYMENT_PENDING','PAYMENT_PROCESSING') then 'CANCEL_PENDING'
      else d.state end,
    'canDispute',coalesce((d.state='HELD' and a.review_open or d.state in ('REFUND_FAILED','PAYMENT_REVIEW'))
      and d.review_requested_at is null,false),
    'attendance',case when m.checked_at is not null then 'GPS'
      when d.review_result='CONFIRMED_ATTENDANCE' then 'OPERATOR' end,
    'pointsEarned',(select f.delta from app_private.friend_points f where f.owner=who and f.dedupe='attended:'||p.id),
    'review',case when d.review_requested_at is not null and (d.reviewed_at is null or d.review_requested_at>d.reviewed_at) then 'OPEN'
      when d.reviewed_at is not null then d.review_result end)
  from app_private.v7_venues v cross join public.app_config c
  left join app_private.v7_participants m on (m.proposal_id,m.user_id)=(p.id,who)
  left join app_private.v12_payments d on (d.proposal,d.person,d.version)=(p.id,who,p.version)
  cross join lateral (select app_private.v12_payment_eligible(who,p) as safe,
    app_private.clock()>p.starts_at+make_interval(mins=>c.checkin_after)
      or not app_private.v7_safe_roster(who,p) as review_open) a
  where v.id=p.venue
$$;

create function app_private.v12_checkin(who uuid,p app_private.v7_proposals,action text,body jsonb) returns jsonb
language plpgsql set search_path='' as $$
declare evidence jsonb; room_id uuid;
begin
  if exists(select 1 from app_private.v7_participants m
    where (m.proposal_id,m.user_id)=(p.id,who) and m.consent_version=p.version and m.checked_at is not null)
  then return jsonb_build_object('status','CHECKED_IN'); end if;
  if not app_private.v12_payment_eligible(who,p) or not exists(select 1 from app_private.v12_payments d
    where (d.proposal,d.person,d.version)=(p.id,who,p.version) and d.state='HELD' and d.amount=p.deposit_amount)
  then raise exception '예치가 완료된 참가자만 체크인할 수 있어요.'; end if;
  evidence:=app_private.v7_checkin(who,p,action,body);
  if evidence->>'status'='CHECKED_IN' then
    select a.room into room_id from app_private.friend_group_activities a where a.id=p.friend_activity;
    perform app_private.friend_points_record(who,'attended','attended:'||p.id,p.id,room_id);
    perform app_private.v12_queue_refund(p.id,who,'ATTENDED',p.version);
    perform app_private.event(who,'pilot_gps_attendance',p.id);
    perform app_private.notice(who,'GPS 참석을 확인했어요','보증금 반환은 결제 확인 후 활동 화면에 표시돼요.',app_private.v12_payment_path(p));
  end if;
  return evidence;
end $$;

-- Keep the same GPS challenge and validation. The minimum of the actual funded
-- group is required for a shared meeting; repeated submissions award once.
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
    where proposal_id=p.id and consent_version=p.version and checked_at between t-make_interval(mins=>c.overlap_minutes) and t)>=(case when not app_private.mock() and p.friend_activity is not null then p.min_people
      when p.direct_peer is not null then 2 else c.checkin_min end)
  then
    update app_private.v7_proposals set verified_at=t where id=p.id;
    perform app_private.event(uid,case when p.direct_peer is null then 'v7_meeting_verified' else 'v82_direct_verified' end,p.id);
  end if;
  return jsonb_build_object('status','CHECKED_IN');
end $$;

create function app_private.v12_payment_review(who uuid,p app_private.v7_proposals,body jsonb) returns boolean
language plpgsql set search_path='' as $$
declare d app_private.v12_payments; result text:=body->>'decision'; room_id uuid;
begin
  if not app_private.v12_admin(who) or result is null or result not in ('REFUND','CONFIRMED_ATTENDANCE','REJECTED')
    or p.id is null then raise exception '관리자 권한 및 심사 상태를 확인해 주세요.'; end if;
  select * into d from app_private.v12_payments
    where (proposal,person,version)=(p.id,(body->>'person')::uuid,p.version);
  if d.id is null or d.person=who or d.state<>'HELD' or p.status<>'CONFIRMED' or d.reviewed_at is not null
    or app_private.clock()<=(select p.starts_at+make_interval(mins=>checkin_after) from public.app_config)
  then return false; end if;
  update app_private.v12_payments set reviewed_at=statement_timestamp(),reviewed_by=who,review_result=result where id=d.id;
  if result='CONFIRMED_ATTENDANCE' and exists(select 1 from app_private.v7_participants
    where (proposal_id,user_id)=(p.id,d.person) and status='JOINED' and consent_version=p.version) then
    select a.room into room_id from app_private.friend_group_activities a where a.id=p.friend_activity;
    perform app_private.friend_points_record(d.person,'attended','attended:'||p.id,p.id,room_id);
    perform app_private.event(d.person,'pilot_operator_attendance',p.id);
  elsif result='CONFIRMED_ATTENDANCE' then
    raise exception '이 약속의 유효한 참가자만 참석 확인할 수 있어요.';
  end if;
  if result in ('REFUND','CONFIRMED_ATTENDANCE') then
    perform app_private.v12_queue_refund(p.id,d.person,'OPERATOR',p.version);
  end if;
  perform app_private.notice(d.person,'참석 심사가 처리됐어요','활동에서 운영자 확인 및 보증금 상태를 확인해 주세요.',app_private.v12_payment_path(p));
  perform app_private.event(who,'pilot_attendance_reviewed',p.id);
  return true;
end $$;

create function app_private.v12_payment_dispute(who uuid,p app_private.v7_proposals,body jsonb) returns void
language plpgsql set search_path='' as $$
declare reason_text text:=btrim(body->>'reason');
begin
  if length(coalesce(reason_text,'')) not between 1 and 500 or
    (app_private.v12_activity_payment(who,p)->'canDispute') is distinct from 'true'::jsonb
  then raise exception '심사 중인 보증금과 이의제기 사유를 확인해 주세요.'; end if;
  update app_private.v12_payments set review_requested_at=statement_timestamp(),review_reason=reason_text
    where (proposal,person,version)=(p.id,who,p.version) and review_requested_at is null;
  if found then perform app_private.event(who,'pilot_attendance_disputed',p.id); end if;
end $$;

alter function public.friend_commitment(text,jsonb) set schema app_private;
alter function app_private.friend_commitment(text,jsonb) rename to friend_commitment_v113;
create function app_private.v12_venue_in_range(who uuid, venue_point extensions.geography) returns boolean
language sql stable set search_path='' as $$
  select exists(select 1 from public.user_locations l
    left join app_private.friend_group_queue q on q.uid=l.user_id
    where l.user_id=who and extensions.st_dwithin(l.point,venue_point,coalesce(q.km,5)*1000))
$$;

create function public.friend_commitment(action text,body jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare who uuid:=auth.uid(); pid uuid; gid uuid; p app_private.v7_proposals; a app_private.friend_group_activities;
begin
  if app_private.mock() then return app_private.friend_commitment_v113(action,body); end if;
  if who is null or jsonb_typeof(body) is distinct from 'object' or length(body::text)>2000 then
    raise exception '약속 요청을 확인해 주세요.'; end if;
  if action='venues' then
    gid:=(body->>'room')::uuid;
    if not app_private.v12_member(who) or not app_private.friend_room(who,gid)
      or not app_private.friend_intro_complete(who,gid) then raise exception '내 친구 그룹에서 장소를 골라 주세요.'; end if;
    return (select coalesce(jsonb_agg(jsonb_build_object('id',v.id,'label',v.label,'area',v.area,'address',v.address)
      order by v.area,v.label,v.id),'[]') from app_private.v7_venues v
      where v.enabled and app_private.v12_venue_in_range(who,v.point));
  end if;
  if action='payment_reconcile' then
    if not app_private.v12_admin(who) then raise exception '관리자 권한이 필요해요.'; end if;
    perform app_private.limit_action(who,'pilot_payment_reconcile',12);
    update app_private.v12_payments set next_attempt=statement_timestamp()
      where id=(body->>'id')::uuid and state in ('REFUND_FAILED','PAYMENT_REVIEW') and lease is null;
    if not found then return 'false'::jsonb; end if;
    perform app_private.event(who,'pilot_payment_reconcile_requested',(body->>'id')::uuid);
    return 'true'::jsonb;
  end if;
  if action in ('review_queue','payment_queue') then
    if not app_private.v12_admin(who) then raise exception '관리자 권한이 필요해요.'; end if;
    if action='review_queue' then
      return (select coalesce(jsonb_agg(to_jsonb(q)),'[]') from (
        select d.proposal as activity,d.person,d.review_reason as "reviewReason",d.review_requested_at as "requestedAt",
          p.starts_at as "startsAt",coalesce(a.title,'2인 약속') as title,coalesce(u.nickname,'참가자') as name,false as mock
        from app_private.v12_payments d join app_private.v7_proposals p on (p.id,p.version)=(d.proposal,d.version)
        left join app_private.friend_group_activities a on a.id=p.friend_activity
        left join public.profiles u on u.user_id=d.person cross join public.app_config c
        where d.state='HELD' and d.reviewed_at is null and p.status='CONFIRMED'
          and app_private.clock()>p.starts_at+make_interval(mins=>c.checkin_after)
        order by d.review_requested_at nulls last,p.starts_at,d.id limit 100) q);
    end if;
    return (select coalesce(jsonb_agg(to_jsonb(q)),'[]') from (
      select id,proposal as activity,state,amount,created_at as "startedAt",review_reason as "reviewReason"
      from app_private.v12_payments where state in ('REFUND_PENDING','REFUND_PROCESSING','REFUND_FAILED','PAYMENT_REVIEW')
      order by created_at,id limit 100) q);
  end if;
  pid:=(body->>'id')::uuid;
  if action<>'status' then
    perform app_private.lock_state();
    perform app_private.limit_action(who,'pilot_commitment_'||action,case when action in ('checkin','challenge') then 8 else 30 end);
  end if;
  select * into p from app_private.v7_proposals where id=pid and (friend_activity is not null or pilot_direct_deposit);
  if p.id is null then return null; end if;
  if action='deposit' then raise exception '실제 보증금 결제 화면에서 개인 참가를 확정해 주세요.'; end if;
  if action='review' then return to_jsonb(app_private.v12_payment_review(who,p,body)); end if;
  if action='status' then
    select * into a from app_private.friend_group_activities where id=p.friend_activity;
    if not exists(select 1 from app_private.v7_participants m where (m.proposal_id,m.user_id)=(p.id,who))
      and not exists(select 1 from app_private.v12_payments d where (d.proposal,d.person)=(p.id,who))
      and not (a.id is not null and app_private.friend_activity_visible(a,who) and app_private.friend_intro_complete(who,a.room))
    then return null; end if;
    return app_private.v12_activity_payment(who,p);
  end if;
  if (body->>'version')::int is distinct from p.version
    or not exists(select 1 from app_private.v7_participants m where (m.proposal_id,m.user_id)=(p.id,who))
  then raise exception '최신 약속과 참가 조건을 확인해 주세요.'; end if;
  if action in ('challenge','checkin') then
    return app_private.v12_checkin(who,p,action,body);
  elsif action='dispute' then
    perform app_private.v12_payment_dispute(who,p,body);
  elsif action in ('cancel','withdraw') then
    if p.pilot_direct_deposit then
      perform public.v7_proposal(action,body);
    else
      perform app_private.friend_commitment_v113(action,body);
    end if;
  else raise exception '현재 약속 상태를 다시 확인해 주세요.';
  end if;
  select * into p from app_private.v7_proposals where id=pid;
  return app_private.v12_activity_payment(who,p);
exception when data_exception then raise exception '약속 요청을 확인해 주세요.';
end $$;

create function app_private.v12_direct_card(who uuid,p app_private.v7_proposals) returns jsonb
language sql stable set search_path='' as $$
  select app_private.v7_card(who,p)||jsonb_build_object('pilotDeposit',true,'canCheckIn',false)
$$;

alter function public.v7_proposal(text,jsonb) set schema app_private;
alter function app_private.v7_proposal(text,jsonb) rename to v7_proposal_v113;
create function public.v7_proposal(action text,body jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare who uuid:=auth.uid(); pid uuid; p app_private.v7_proposals; mine app_private.v7_participants; result jsonb;
begin
  if app_private.mock() then return app_private.v7_proposal_v113(action,body); end if;
  if jsonb_typeof(body) is distinct from 'object' or length(body::text)>2000 then raise exception '약속 요청을 확인해 주세요.'; end if;
  pid:=(body->>'id')::uuid;
  select * into p from app_private.v7_proposals where id=pid and pilot_direct_deposit;
  if p.id is null then
    result:=app_private.v7_proposal_v113(action,body);
    if action='search' then
      return result||jsonb_build_object('directDeposit',case when app_private.v12_allowed(who,'payment') then 5000 end);
    end if;
    if action='list' then
      return (select coalesce(jsonb_agg(
        case when a.pilot_direct_deposit then item.value||jsonb_build_object('pilotDeposit',true,'canCheckIn',false)
          else item.value end order by item.position),'[]')
        from jsonb_array_elements(result) with ordinality item(value,position)
        left join app_private.v7_proposals a on a.id=(item.value->>'id')::uuid);
    end if;
    if action='create' and body->'direct'='true'::jsonb then
      select * into p from app_private.v7_proposals where id=(result->>'id')::uuid and pilot_direct_deposit;
      if p.id is not null then return app_private.v12_direct_card(who,p); end if;
    end if;
    return result;
  end if;

  if action='detail' then return app_private.v12_direct_card(who,p); end if;
  if action='chat' then return app_private.v7_proposal_v113(action,body); end if;
  perform app_private.lock_state();
  perform app_private.limit_action(who,'pilot_direct_'||action,case when action in ('challenge','checkin') then 8 else 30 end);
  select * into p from app_private.v7_proposals where id=pid and pilot_direct_deposit;
  select * into mine from app_private.v7_participants where (proposal_id,user_id)=(pid,who);
  if mine.user_id is null or (body->>'version')::int is distinct from p.version then
    raise exception '약속 참가 내역을 확인해 주세요.'; end if;
  if action='withdraw' and who=p.direct_peer and mine.status='WITHDRAWN' or action='cancel' and who=p.host and p.status='CANCELLED' then
    return app_private.v12_direct_card(who,p);
  elsif action in ('challenge','checkin') then
    return app_private.v12_checkin(who,p,action,body);
  elsif action='accept' and who=p.direct_peer and mine.status='INVITED' and p.status='PROPOSED' and p.expires_at>app_private.clock()
    and body->'agreed'='true'::jsonb and app_private.v12_allowed(who,'payment') and app_private.v12_allowed(p.host,'payment')
    and app_private.v7_compatible(p,array[p.host,p.direct_peer]) then
    update app_private.v7_participants set status='INVITED',consent_version=null where proposal_id=pid;
    update app_private.v7_proposals set status='CONSENT_PENDING' where id=pid;
    perform app_private.notice(p.host,'2인 약속 제안을 수락했어요','개별 보증금 예치 후 약속이 확정돼요.',app_private.v12_payment_path(p));
    perform app_private.event(who,'v82_direct_accepted',pid);
  elsif action in ('withdraw','cancel') and (action='withdraw' and who=p.direct_peer or action='cancel' and who=p.host)
    and p.status in ('PROPOSED','CONSENT_PENDING','CONFIRMED') and app_private.clock()<p.starts_at
    and not exists(select 1 from app_private.v7_participants m where m.proposal_id=pid and m.checked_at is not null) then
    if action='withdraw' then
      update app_private.v7_participants set status='WITHDRAWN',consent_version=null where (proposal_id,user_id)=(pid,who);
    end if;
    update app_private.v7_proposals set status='CANCELLED' where id=pid;
    delete from app_private.v7_checkin_challenges where proposal_id=pid;
    perform app_private.event(who,'pilot_direct_cancelled',pid);
  elsif action='edit' and p.status='PROPOSED' or action='send' then
    perform app_private.v7_proposal_v113(action,body);
  else raise exception '현재 2인 약속 상태를 확인해 주세요.';
  end if;
  select * into p from app_private.v7_proposals where id=pid;
  return app_private.v12_direct_card(who,p);
exception when data_exception then raise exception '약속 요청을 확인해 주세요.';
end $$;

create or replace function app_private.friend_commitment_tick() returns void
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

  if not app_private.mock() then return; end if;
  insert into public.notifications(user_id,title,body,path,created_at)
  select m.user_id,due.title,due.body,'/my-group?activity='||appointment.id,t
  from app_private.v7_proposals appointment
  join app_private.v7_participants m on m.proposal_id=appointment.id
  cross join public.app_config c
  cross join lateral (
    select '모의 보증금 예치가 곧 마감돼요' title,'일정과 장소를 확인하고 내 참가를 확정해 주세요.' body
    where m.status='INVITED'
      and t<appointment.expires_at and appointment.expires_at<=t+interval '6 hours'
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

create function app_private.v12_payment_maintenance() returns void
language plpgsql set search_path='' as $$
declare endpoint text; worker text;
begin
  if app_private.mock() then return; end if;
  perform app_private.lock_state();
  update app_private.v7_proposals set status='CANCELLED' where id in (
    select id from app_private.v7_proposals p where pilot_direct_deposit
      and ((p.status in ('PROPOSED','CONSENT_PENDING') and p.expires_at<=app_private.clock())
        or (p.status='CONFIRMED' and p.starts_at>app_private.clock()
          and not app_private.v7_safe_roster(p.host,p)
          and not exists(select 1 from app_private.v7_participants m where m.proposal_id=p.id and m.checked_at is not null)))
    order by expires_at limit 100);
  if to_regclass('vault.decrypted_secrets') is null or to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') is null
    or not exists(select 1 from app_private.v12_payments where next_attempt<=statement_timestamp())
  then return; end if;
  execute $vault$
    select max(decrypted_secret) filter(where name='dongne_payment_worker_endpoint'),
      max(decrypted_secret) filter(where name='dongne_payment_worker_secret')
    from vault.decrypted_secrets where name in ('dongne_payment_worker_endpoint','dongne_payment_worker_secret')
  $vault$ into endpoint,worker;
  if endpoint !~ '^https://[a-z0-9.-]+/functions/v1/pilot-payments/worker$' or length(worker)<32 then return; end if;
  if endpoint is not null and worker is not null then
    execute 'select net.http_post(url:=$1,headers:=$2,body:=$3,timeout_milliseconds:=90000)'
      using endpoint,jsonb_build_object('Content-Type','application/json','x-pilot-worker-secret',worker),'{}'::jsonb;
  end if;
end $$;
select cron.schedule('dongne-pilot-payments','* * * * *','select app_private.v12_payment_maintenance()');

revoke all on function app_private.friend_commitment_v113(text,jsonb),app_private.v7_proposal_v113(text,jsonb),
  app_private.v12_venue_in_range(uuid,extensions.geography),
  app_private.v12_activity_payment(uuid,app_private.v7_proposals),app_private.v12_checkin(uuid,app_private.v7_proposals,text,jsonb),
  app_private.v12_payment_review(uuid,app_private.v7_proposals,jsonb),app_private.v12_payment_dispute(uuid,app_private.v7_proposals,jsonb),
  app_private.v12_direct_card(uuid,app_private.v7_proposals),app_private.v12_payment_maintenance() from public,anon,authenticated;
revoke all on function public.friend_commitment(text,jsonb),public.v7_proposal(text,jsonb) from public,anon,authenticated;
grant execute on function public.friend_commitment(text,jsonb),public.v7_proposal(text,jsonb) to authenticated;

alter function app_private.friend_commitment_open(uuid,app_private.friend_group_activities,int,text,uuid[],int)
  rename to friend_commitment_open_v113;

create function app_private.friend_commitment_open(who uuid,a app_private.friend_group_activities,selected int,
  venue_id text,roster uuid[],required_minimum int) returns void
language plpgsql set search_path='' as $$
begin
  if not app_private.mock() then
    if not app_private.v12_allowed(who,'payment') or exists(select 1 from unnest(roster) u where not app_private.v12_allowed(u,'payment'))
      then raise exception '선택된 참가자의 파일럿 보증금 이용 상태를 확인해 주세요.'; end if;
    if not exists(select 1 from app_private.v7_venues v where v.id=venue_id and v.enabled
      and not exists(select 1 from unnest(roster) u where not app_private.v12_venue_in_range(u,v.point)))
      then raise exception '참가자 모두의 이동 범위에 있는 공개 장소를 골라 주세요.'; end if;
  end if;
  perform app_private.friend_commitment_open_v113(who,a,selected,venue_id,roster,required_minimum);
end $$;

revoke all on function app_private.friend_commitment_open(uuid,app_private.friend_group_activities,int,text,uuid[],int),
  app_private.friend_commitment_open_v113(uuid,app_private.friend_group_activities,int,text,uuid[],int) from public,anon,authenticated;
