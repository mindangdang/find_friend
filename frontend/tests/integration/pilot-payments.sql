begin;
do $$
declare
  a constant uuid:='10000000-0000-4000-8000-000000000001';
  b constant uuid:='10000000-0000-4000-8000-000000000002';
  outsider constant uuid:='10000000-0000-4000-8000-000000000003';
  reviewer constant uuid:='10000000-0000-4000-8000-000000000030';
  now_at timestamptz:=statement_timestamp();
  starts timestamptz:=statement_timestamp()+interval '19 minutes';
  group_id uuid; activity_id uuid; next_id uuid; pa uuid; pb uuid; late_payment uuid;
  challenge jsonb; data jsonb; packet jsonb; retry_lease uuid; expired_lease uuid; bad_location jsonb;
begin
  assert app_private.mock() and exists(select 1 from app_private.local_fixture_authorization),
    'Disposable fixtures required';
  assert not has_function_privilege('authenticated','public.pilot_payment_observe(uuid,text,text,timestamptz,timestamptz)','EXECUTE');
  assert not has_function_privilege('authenticated','public.pilot_payment_lookup(uuid,uuid)','EXECUTE');
  assert not has_function_privilege('anon','public.pilot_payment_begin(uuid,uuid,int,text,text,text)','EXECUTE');
  update app_private.runtime set mock=false, environment='staging',test_now=null;
  update public.identity_verifications set provider='portone_v2' where user_id in (a,b,reviewer);
  update public.face_verifications set provider='operator_review' where user_id in (a,b,reviewer);
  update app_private.v12_settings set payment=true, policy_version='fixture-1',
    terms_url='https://example.test/terms',privacy_url='https://example.test/privacy';
  insert into app_private.v12_pilot_members(uid,approved) values(a,true),(b,true) on conflict(uid) do update set approved=true;
  insert into app_private.v12_policy_acceptances(uid,version) values(a,'fixture-1'),(b,'fixture-1');

  insert into public.groups(name,description,status,created_at,activated_at)
    values('격리 운영 결제 검사','격리된 로컬 검사','ACTIVE',now_at,now_at) returning id into group_id;
  insert into public.group_members(group_id,user_id,joined_at) values(group_id,a,now_at),(group_id,b,now_at);
  insert into app_private.friend_group_matches(state,room) values('ACTIVE',group_id);
  insert into app_private.friend_group_activities(id,room,title,venue,budget,minutes,options,minimum,system_template)
    values(gen_random_uuid(),group_id,'보증금 검사','공개 장소 선택 필요',0,60,array[starts],3,'walk') returning id into activity_id;
  perform set_config('request.jwt.claim.sub',a::text,true);
  perform public.friend_activity('vote',jsonb_build_object('room',group_id,'id',activity_id,'choices',jsonb_build_array(1)));
  perform set_config('request.jwt.claim.sub',b::text,true);
  perform public.friend_activity('vote',jsonb_build_object('room',group_id,'id',activity_id,'choices',jsonb_build_array(1)));
  insert into app_private.v7_venues(id,label,area,address,point,enabled) values
    ('fixture-distant','합성 원거리 장소','테스트','테스트 주소',app_private.points(127.4,36.35),true),
    ('fixture-disabled','합성 중지 장소','테스트','테스트 주소',app_private.points(126.896,37.554),false);
  assert public.friend_commitment('venues',jsonb_build_object('room',group_id)) @> '[{"id":"mangwon"}]'::jsonb;
  assert not (public.friend_commitment('venues',jsonb_build_object('room',group_id)) @> '[{"id":"fixture-distant"}]'::jsonb);
  assert not (public.friend_commitment('venues',jsonb_build_object('room',group_id)) @> '[{"id":"fixture-disabled"}]'::jsonb);
  begin
    perform public.friend_activity('confirm',jsonb_build_object('room',group_id,'id',activity_id,'option',1,'venueId','fixture-distant','twoPerson',true));
    raise exception 'A venue outside participant travel range was accepted';
  exception when raise_exception then
    assert SQLERRM like '%이동 범위%', SQLERRM;
  end;
  perform public.friend_activity('confirm',jsonb_build_object('room',group_id,'id',activity_id,'option',1,'venueId','mangwon','twoPerson',true));
  perform app_private.v12_remind();
  perform app_private.v12_remind();
  assert (select count(*)=2 from public.notifications
    where path='/my-group?activity='||activity_id and title='보증금 납부가 곧 마감돼요'),
    'One deposit deadline reminder per eligible member';

  begin
    perform public.pilot_payment_begin(a,activity_id,1,'LIVE','fixture-store','fixture-channel');
    raise exception 'Live charge allowed in staging';
  exception when raise_exception then
    assert SQLERRM like '%현재 보증금 결제%', SQLERRM;
  end;
  begin
    perform public.pilot_payment_begin(outsider,activity_id,1,'TEST','fixture-store','fixture-channel');
    raise exception 'Outsider allowed to charge';
  exception when raise_exception then
    assert SQLERRM like '%현재 보증금 결제%', SQLERRM;
  end;
  pa:=public.pilot_payment_begin(a,activity_id,1,'TEST','fixture-store','fixture-channel');
  assert public.pilot_payment_begin(a,activity_id,1,'TEST','fixture-store','fixture-channel')=pa;
  pb:=public.pilot_payment_begin(b,activity_id,1,'TEST','fixture-store','fixture-channel');
  assert public.pilot_payment_lookup(pb,a) is null, 'Receipt belongs to authenticated payer';
  assert public.pilot_payment_observe(pa,'PROCESSING',null,now_at,null)='PAYMENT_PROCESSING';
  assert public.pilot_payment_observe(pa,'PAID','test-pa',now_at+interval '2 minutes',now_at)='PAYMENT_PROCESSING';
  assert public.pilot_payment_observe(pa,'PAID','test-pa',now_at+interval '4 seconds',now_at)='HELD';
  assert public.pilot_payment_observe(pa,'FAILED',null,now_at+interval '2 seconds',null)='HELD';
  packet:=jsonb_build_object('id',activity_id,'version',1);
  assert public.friend_commitment('status',packet)->>'status'='CONSENT_PENDING';
  begin
    perform public.friend_commitment('challenge',packet);
    raise exception 'A non-paying participant obtained a GPS challenge';
  exception when raise_exception then
    assert SQLERRM like '%예치가 완료된 참가자%', SQLERRM;
  end;
  assert public.pilot_payment_observe(pb,'PAID','test-pb',now_at+interval '4 seconds',now_at)='HELD';
  assert public.pilot_payment_observe(pb,'PAID','test-pb',now_at+interval '4 seconds',now_at)='HELD';
  assert public.friend_commitment('status',packet)->>'status'='CONFIRMED';
  perform app_private.v12_remind();
  perform app_private.v12_remind();
  assert (select count(*)=2 from public.notifications
    where path='/my-group?activity='||activity_id and title='위치로 참석을 확인할 수 있어요');
  assert (select count(*)=2 from public.audit_logs where entity=activity_id and event='pilot_deposit_paid');
  assert (select count(*)=0 from app_private.v7_mock_deposits where proposal_id=activity_id);

  update app_private.v12_settings set payment=false;
  data:=packet||jsonb_build_object('lat',37.5539,'lon',126.8959,'accuracy',15,'measuredAt',clock_timestamp(),'mocked',false);
  challenge:=public.friend_commitment('challenge',packet);
  perform set_config('request.jwt.claim.sub',a::text,true);
  assert public.friend_commitment('checkin',data||challenge)->>'status'='RETRY', 'Challenge is bound to its participant';
  perform set_config('request.jwt.claim.sub',b::text,true);
  assert public.friend_commitment('checkin',data||challenge||jsonb_build_object('measuredAt',clock_timestamp()-interval '1 minute'))->>'status'='RETRY';
  assert public.friend_commitment('checkin',data||challenge)->>'status'='RETRY', 'Rejected location consumes the challenge';
  foreach bad_location in array array[
    '{"lon":127.4}'::jsonb, '{"accuracy":51}'::jsonb, '{"mocked":true}'::jsonb, '{"lat":"invalid"}'::jsonb
  ] loop
    challenge:=public.friend_commitment('challenge',packet);
    assert public.friend_commitment('checkin',data||challenge||bad_location)->>'status'='RETRY';
  end loop;
  challenge:=public.friend_commitment('challenge',packet);
  update app_private.v7_checkin_challenges set issued_at=clock_timestamp()-interval '3 minutes'
    where (proposal_id,user_id)=(activity_id,b);
  assert public.friend_commitment('checkin',data||challenge)->>'status'='RETRY', 'Expired challenges cannot verify attendance';
  assert not exists(select 1 from app_private.friend_points where owner=b and dedupe='attended:'||activity_id);
  assert public.pilot_payment_lookup(pb,b)->>'state'='HELD';
  update app_private.rate_limits set bucket=date_trunc('minute',clock_timestamp())-interval '1 minute'
    where (user_id,action)=(b,'pilot_commitment_checkin');
  challenge:=public.friend_commitment('challenge',packet);
  data:=data||challenge||jsonb_build_object('measuredAt',clock_timestamp());
  assert public.friend_commitment('checkin',data)->>'status'='CHECKED_IN';
  assert public.friend_commitment('checkin',data)->>'status'='CHECKED_IN';
  assert public.friend_commitment('status',packet)->>'deposit'='REFUND_PENDING';
  assert (select count(*)=1 from app_private.friend_points where owner=b and dedupe='attended:'||activity_id);
  assert (select verified_at is null from app_private.v7_proposals where id=activity_id),
    'A funded individual gets attendance credit before a shared meeting reaches quorum';
  select (row->>'lease')::uuid into retry_lease from jsonb_array_elements(public.pilot_payment_claim()) row where row->>'id'=pb::text;
  assert retry_lease is not null, 'Existing obligations survive payment kill switch';
  assert not public.pilot_payment_cancel_ready(pb,gen_random_uuid());
  assert public.pilot_payment_cancel_ready(pb,retry_lease);
  assert public.friend_commitment('status',packet)->>'deposit'='REFUND_PROCESSING';
  assert public.pilot_payment_observe(pb,'REFUNDING','test-pb',now_at+interval '7 seconds',now_at)='REFUND_PROCESSING';
  update app_private.v12_payments set next_attempt=now_at-interval '1 second' where id=pb;
  assert not exists(select 1 from jsonb_array_elements(public.pilot_payment_claim()) row where row->>'id'=pb::text),
    'A due provider observation must not permit a second claim while the first lease is valid';
  expired_lease:=retry_lease;
  update app_private.v12_payments set lease_expires_at=now_at-interval '1 second' where id=pb;
  assert not public.pilot_payment_cancel_ready(pb,expired_lease);
  select (row->>'lease')::uuid into retry_lease from jsonb_array_elements(public.pilot_payment_claim()) row where row->>'id'=pb::text;
  assert retry_lease is not null and retry_lease<>expired_lease;
  perform public.pilot_payment_finish(pb,expired_lease);
  assert public.pilot_payment_cancel_ready(pb,retry_lease), 'An expired worker cannot finish a newly claimed refund';
  assert (select returned_at is null from app_private.v12_payments where id=pb);
  assert public.pilot_payment_observe(pb,'REFUNDED','test-pb',now_at+interval '9 seconds',now_at)='REFUNDED';
  perform public.pilot_payment_finish(pb,retry_lease);
  assert public.friend_commitment('status',packet)->>'deposit'='REFUNDED';
  assert public.pilot_payment_observe(pb,'REFUNDED','test-pb',now_at+interval '9 seconds',now_at)='REFUNDED';
  assert public.pilot_payment_observe(pb,'PAID','test-pb',now_at+interval '4 seconds',now_at)='REFUNDED';
  assert (select count(*)=1 from public.audit_logs where entity=activity_id and event='pilot_deposit_returned');

  starts:=now_at+interval '2 days';
  update app_private.v12_settings set payment=true;
  insert into public.groups(name,description,status,created_at,activated_at)
    values('격리 결제 취소 검사','격리된 로컬 검사','ACTIVE',now_at,now_at) returning id into group_id;
  insert into public.group_members(group_id,user_id,joined_at) values(group_id,a,now_at),(group_id,b,now_at);
  insert into app_private.friend_group_matches(state,room) values('ACTIVE',group_id);
  insert into app_private.friend_group_activities(id,room,title,venue,budget,minutes,options,minimum,system_template)
    values(gen_random_uuid(),group_id,'마감 검사','공개 장소 선택 필요',0,60,array[starts],3,'walk') returning id into next_id;
  perform set_config('request.jwt.claim.sub',a::text,true);
  perform public.friend_activity('vote',jsonb_build_object('room',group_id,'id',next_id,'choices',jsonb_build_array(1)));
  perform set_config('request.jwt.claim.sub',b::text,true);
  perform public.friend_activity('vote',jsonb_build_object('room',group_id,'id',next_id,'choices',jsonb_build_array(1)));
  perform public.friend_activity('confirm',jsonb_build_object('room',group_id,'id',next_id,'option',1,'venueId','mangwon','twoPerson',true));
  late_payment:=public.pilot_payment_begin(b,next_id,1,'TEST','fixture-store','fixture-channel');
  perform public.friend_commitment('cancel',jsonb_build_object('id',next_id,'version',1));
  assert public.pilot_payment_observe(late_payment,'PAID','test-late',now_at+interval '10 seconds',now_at)='REFUND_PENDING';
  assert not exists(select 1 from app_private.v7_participants where proposal_id=next_id and status='JOINED');
  select (row->>'lease')::uuid into retry_lease from jsonb_array_elements(public.pilot_payment_claim()) row where row->>'id'=late_payment::text;
  assert public.pilot_payment_cancel_ready(late_payment,retry_lease);
  update app_private.v12_payments set first_cancel_at=now_at-interval '3 hours' where id=late_payment;
  assert not public.pilot_payment_cancel_ready(late_payment,retry_lease);
  perform public.pilot_payment_finish(late_payment,retry_lease);
  assert public.pilot_payment_lookup(late_payment,b)->>'state'='REFUND_FAILED';
  perform set_config('request.jwt.claim.sub',reviewer::text,true);
  perform set_config('request.jwt.claims','{"aal":"aal1"}',true);
  begin
    perform public.friend_commitment('payment_queue');
    raise exception 'Unverified administrator saw payment exceptions';
  exception when raise_exception then
    assert SQLERRM like '%관리자 권한%', SQLERRM;
  end;
  perform set_config('request.jwt.claims','{"aal":"aal2"}',true);
  assert public.friend_commitment('payment_queue')@>jsonb_build_array(jsonb_build_object('id',late_payment,'state','REFUND_FAILED'));
  assert public.friend_commitment('payment_reconcile',jsonb_build_object('id',late_payment))='true'::jsonb;

  starts:=(date_trunc('day',now_at at time zone 'Asia/Seoul')+interval '4 days 13 hours') at time zone 'Asia/Seoul';
  insert into app_private.v7_preferences(user_id,discoverable) values(a,true),(b,true)
    on conflict(user_id) do update set discoverable=excluded.discoverable;
  insert into app_private.v82_preferences(uid,direct_purpose) values(b,array['friend'])
    on conflict(uid) do update set direct_purpose=excluded.direct_purpose;
  insert into app_private.kakao_transit_consent(user_id,consented_at) values(a,now_at),(b,now_at) on conflict do nothing;
  insert into public.transit_time_cache(from_id,to_id,from_revision,to_revision,minutes,expires_at,provider)
    select x.user_id,y.user_id,x.revision,y.revision,10,now_at+interval '5 days','kakao'
    from public.user_locations x cross join public.user_locations y
    where x.user_id in(a,b) and y.user_id in(a,b) and x.user_id<>y.user_id
    on conflict(from_id,to_id) do update set from_revision=excluded.from_revision,to_revision=excluded.to_revision,
      minutes=excluded.minutes,expires_at=excluded.expires_at,provider=excluded.provider,route_status='OK';
  assert app_private.route_pair_state(a,b)='ready', 'Simulated Kakao route must be ready';
  perform set_config('request.jwt.claim.sub',a::text,true);
  data:=public.v7_proposal('create',jsonb_build_object('direct',true,'agreed',true,'people',jsonb_build_array(b),
    'activity','coffee','purpose','friend','open',false,'startsAt',starts,'endsAt',starts+interval '1 hour',
    'venueId','mangwon','budget',0,'requestId',gen_random_uuid()));
  assert data->>'pilotDeposit'='true' and data->>'status'='PROPOSED',data::text;
  next_id:=(data->>'id')::uuid;
  packet:=jsonb_build_object('id',next_id,'version',(data->>'version')::int,'agreed',true);
  perform set_config('request.jwt.claim.sub',outsider::text,true);
  assert public.v7_proposal('detail',packet) is null;
  perform set_config('request.jwt.claim.sub',b::text,true);
  assert public.v7_proposal('accept',packet)->>'status'='CONSENT_PENDING';
  update public.transit_time_cache set expires_at=now_at-interval '1 minute'
    where from_id in(a,b) and to_id in(a,b);
  pa:=public.pilot_payment_begin(a,next_id,(packet->>'version')::int,'TEST','fixture-store','fixture-channel');
  pb:=public.pilot_payment_begin(b,next_id,(packet->>'version')::int,'TEST','fixture-store','fixture-channel');
  assert public.pilot_payment_observe(pa,'PAID','test-direct-pa',now_at+interval '11 seconds',now_at)='HELD';
  assert public.v7_proposal('detail',packet)->>'status'='CONSENT_PENDING';
  assert public.pilot_payment_observe(pb,'PAID','test-direct-pb',now_at+interval '11 seconds',now_at)='HELD';
  assert public.v7_proposal('detail',packet)->>'status'='CONFIRMED';
  assert public.v7_proposal('withdraw',packet)->>'status'='CANCELLED';
  assert public.pilot_payment_lookup(pa,a)->>'state'='REFUND_PENDING';
  assert public.pilot_payment_lookup(pb,b)->>'state'='REFUND_PENDING';
end $$;
rollback;
