begin;
do $$ begin
  assert app_private.mock() and exists(select 1 from app_private.local_fixture_authorization),
    'Disposable fixtures required';
end $$;
create function pg_temp.fail_mock_refund() returns trigger language plpgsql as $$
begin
  if current_setting('dongne.test_fail_refund',true)='on' and old.refunded_at is null and new.refunded_at is not null then
    raise exception 'Simulated mock refund write failure' using errcode='P7654';
  end if;
  return new;
end $$;
create trigger test_fail_refund before update of refunded_at on app_private.v7_mock_deposits
for each row execute function pg_temp.fail_mock_refund();

do $$
declare
  roster constant uuid[]:=array[
    '10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002',
    '10000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000004'
  ]::uuid[];
  reviewer constant uuid:='10000000-0000-4000-8000-000000000030';
  gid uuid; mid uuid; aid uuid; timed_out uuid; person uuid;
  starts timestamptz:=app_private.clock()+interval '2 days'; request jsonb; held jsonb; gps jsonb; challenge jsonb;
begin
  assert has_function_privilege('authenticated','public.friend_commitment(text,jsonb)','EXECUTE');
  assert not has_function_privilege('anon','public.friend_commitment(text,jsonb)','EXECUTE');
  insert into public.groups(name,description,status,created_at,activated_at)
    values('보증금 검사','격리된 로컬 검사','ACTIVE',app_private.clock(),app_private.clock()) returning id into gid;
  insert into public.group_members(group_id,user_id,joined_at)
    select gid,member,app_private.clock() from unnest(roster) v(member);
  insert into app_private.friend_group_matches(state,room) values('ACTIVE',gid) returning id into mid;
  insert into app_private.friend_group_activities(id,room,title,venue,budget,minutes,options,minimum,system_template)
    values(gen_random_uuid(),gid,'두 사람 산책','도심·공개 장소 선택 필요',0,60,array[starts],3,'walk') returning id into aid;

  foreach person in array roster[1:2] loop
    perform set_config('request.jwt.claim.sub',person::text,true);
    perform public.friend_activity('vote',jsonb_build_object('room',gid,'id',aid,'choices',jsonb_build_array(1)));
  end loop;
  request:=jsonb_build_object('room',gid,'id',aid,'option',1,'venueId','mangwon');
  begin
    perform public.friend_activity('confirm',request);
    raise exception 'Two people proceeded without making the explicit choice';
  exception when raise_exception then
    assert SQLERRM like '%최소 인원%';
  end;
  begin
    perform public.friend_activity('confirm',request||'{"twoPerson":true,"venueId":"missing"}');
    raise exception 'Uncurated venue was accepted';
  exception when raise_exception then
    assert SQLERRM like '%공개 장소%';
  end;
  perform public.friend_activity('confirm',request||'{"twoPerson":true}');
  assert (select count(*)=0 from app_private.v7_mock_deposits where proposal_id=aid), 'Venue choice never deposits';

  request:=jsonb_build_object('id',aid,'version',1,'amount',5000,'agreed',true);
  held:=public.friend_commitment('status',request);
  assert held->>'status'='CONSENT_PENDING' and held->>'venue'='망원한강공원'
    and held->>'minimum'='2' and held->>'funded'='0' and held->>'canCheckIn'='false';
  assert public.v7_proposal('detail',request) is null, 'The ordinary V7 API must not expose a private group commitment';
  assert public.v7_proposal('cancel',request) is null, 'The ordinary V7 API must not cancel a group commitment';

  perform set_config('request.jwt.claim.sub',reviewer::text,true);
  assert public.friend_commitment('status',request) is null, 'Outside users cannot read the commitment';
  perform set_config('request.jwt.claim.sub',roster[3]::text,true);
  held:=public.friend_commitment('status',request);
  assert held->>'funded'='0' and held->>'venue' is null and held->>'deposit' is null;
  begin
    perform public.friend_commitment('deposit',request);
    raise exception 'A group member outside the selected roster deposited';
  exception when raise_exception then
    assert SQLERRM like '%선택된 참가자%';
  end;
  perform set_config('request.jwt.claim.sub',roster[1]::text,true);
  begin
    perform public.friend_commitment('deposit',request||'{"amount":4999}');
    raise exception 'Forged payment amount was accepted';
  exception when raise_exception then
    assert SQLERRM like '%5,000원%';
  end;
  begin
    perform public.friend_commitment('deposit',request||'{"agreed":false}');
    raise exception 'A user deposited without explicit consent';
  exception when raise_exception then
    assert SQLERRM like '%참가 동의%';
  end;
  update public.identity_verifications set provider='fixture-verification' where user_id=roster[1];
  update public.face_verifications set provider='fixture-verification' where user_id=roster[1];
  update app_private.runtime set mock=false where singleton;
  assert app_private.active(roster[1]) and not app_private.mock();
  begin
    perform public.friend_commitment('deposit',request);
    raise exception 'A hosted group appointment simulated a payment';
  exception when raise_exception then
    assert SQLERRM like '%실제 보증금 결제%';
  end;
  update app_private.runtime set mock=true where singleton;

  held:=public.friend_commitment('deposit',request);
  assert held->>'status'='CONSENT_PENDING' and held->>'deposit'='HELD' and held->>'funded'='1';
  assert public.friend_commitment('deposit',request)=held;
  assert (select count(*)=1 from app_private.v7_mock_deposits where proposal_id=aid);
  assert (select count(*)=0 from app_private.friend_group_ballots where activity=aid and confirmed);
  begin
    perform public.friend_commitment('challenge',request);
    raise exception 'Participant requested a challenge before quorum';
  exception when raise_exception then
    assert SQLERRM like '%지금은 체크인%';
  end;

  perform set_config('request.jwt.claim.sub',roster[2]::text,true);
  held:=public.friend_commitment('deposit',request);
  assert held->>'status'='CONFIRMED' and held->>'funded'='2';
  assert (select count(*)=2 from app_private.friend_group_ballots where activity=aid and confirmed);
  assert (select count(*)=2 from app_private.friend_points where dedupe='confirmed:'||aid);
  update app_private.runtime set test_now=starts where singleton;
  perform app_private.friend_commitment_tick();
  perform app_private.friend_commitment_tick();
  assert (select count(*)=2 from public.notifications where path='/my-group?activity='||aid
    and title='친구 그룹 활동에 체크인할 수 있어요'), 'Check-in notices are sent once to each paid participant';

  gps:=jsonb_build_object('lat',37.5539,'lon',126.8959,'accuracy',15,'measuredAt',clock_timestamp(),'mocked',false);
  challenge:=public.friend_commitment('challenge',request);
  assert public.friend_commitment('checkin',request||gps||challenge||'{"lat":35.1}')->>'status'='RETRY';
  assert public.friend_commitment('checkin',request||gps||challenge)->>'status'='RETRY', 'Challenge consumed after rejection';
  challenge:=public.friend_commitment('challenge',request);
  assert public.friend_commitment('checkin',request||gps||challenge||'{"accuracy":999999}')->>'status'='RETRY';
  assert public.friend_commitment('status',request)->>'deposit'='HELD';
  challenge:=public.friend_commitment('challenge',request);
  begin
    perform set_config('dongne.test_fail_refund','on',true);
    perform public.friend_commitment('checkin',request||gps||challenge);
    raise exception 'The simulated refund failure did not trigger';
  exception when sqlstate 'P7654' then
    held:=public.friend_commitment('status',request);
    assert held->>'deposit'='HELD' and held->>'attendance' is null, 'Refund failure rolls back check-in';
    assert not exists(select 1 from app_private.friend_points where dedupe='attended:'||aid);
  end;
  assert public.friend_commitment('checkin',request||gps||challenge)->>'status'='CHECKED_IN';
  assert public.friend_commitment('checkin',request||gps||challenge)->>'status'='CHECKED_IN';
  held:=public.friend_commitment('status',request);
  assert held->>'deposit'='REFUNDED' and held->>'attendance'='GPS' and held->>'canCheckIn'='false';
  assert (select count(*)=1 from app_private.friend_points where dedupe='attended:'||aid);
  assert (select count(*)=1 from public.notifications where user_id=roster[2] and path='/my-group?activity='||aid
    and title='모의 보증금을 반환했어요');

  update app_private.runtime set test_now=starts+interval '3 hours' where singleton;
  perform set_config('request.jwt.claim.sub',roster[1]::text,true);
  perform public.friend_activity('attend',jsonb_build_object('room',gid,'id',aid,'present',true));
  held:=public.friend_commitment('status',request);
  assert held->>'attendance' is null and held->>'deposit'='UNDER_REVIEW' and held->>'canDispute'='true';
  held:=public.friend_commitment('dispute',request||'{"reason":"장소에 있었지만 실내 위치 신호가 약했어요."}');
  assert held->>'review'='OPEN' and held->>'canDispute'='false';
  begin
    perform public.friend_commitment('review',request||jsonb_build_object('person',roster[1],'decision','CONFIRMED_ATTENDANCE'));
    raise exception 'A participant decided their own claim';
  exception when raise_exception then
    assert SQLERRM like '%관리자 권한%';
  end;
  perform set_config('request.jwt.claim.sub',reviewer::text,true);
  assert exists(select 1 from jsonb_array_elements(public.friend_commitment('review_queue')) where value->>'activity'=aid::text);
  perform public.friend_commitment('review',request||jsonb_build_object('person',roster[1],'decision','CONFIRMED_ATTENDANCE'));
  perform public.friend_commitment('review',request||jsonb_build_object('person',roster[1],'decision','REFUND'));
  perform set_config('request.jwt.claim.sub',roster[1]::text,true);
  held:=public.friend_commitment('status',request);
  assert held->>'attendance'='OPERATOR' and held->>'deposit'='REFUNDED' and held->>'review'='CONFIRMED_ATTENDANCE';
  assert (select count(*)=2 from app_private.friend_points where dedupe='attended:'||aid);

  starts:=app_private.clock()+interval '4 hours';
  insert into app_private.friend_group_activities(id,room,proposer,title,venue,budget,minutes,options,minimum)
    values(gen_random_uuid(),gid,roster[1],'그룹 활동','공개 장소 선택 필요',0,60,array[starts],3) returning id into timed_out;
  foreach person in array roster loop
    perform set_config('request.jwt.claim.sub',person::text,true);
    perform public.friend_activity('vote',jsonb_build_object('room',gid,'id',timed_out,'choices',jsonb_build_array(1)));
  end loop;
  perform set_config('request.jwt.claim.sub',roster[1]::text,true);
  perform public.friend_activity('confirm',jsonb_build_object('room',gid,'id',timed_out,'option',1,'venueId','mangwon'));
  request:=request||jsonb_build_object('id',timed_out);
  perform public.friend_commitment('deposit',request);
  perform app_private.friend_commitment_tick();
  perform app_private.friend_commitment_tick();
  assert (select count(*)=3 from public.notifications where path='/my-group?activity='||timed_out
    and title='모의 보증금 예치가 곧 마감돼요'), 'One funding reminder for each remaining invitee';
  update app_private.runtime set test_now=starts where singleton;
  perform app_private.friend_commitment_tick();
  held:=public.friend_commitment('status',request);
  assert held->>'status'='CANCELLED' and held->>'deposit'='REFUNDED', 'Unfunded appointment expires and releases outstanding holds';
  assert (select count(*)=0 from app_private.friend_points where dedupe='confirmed:'||timed_out);
end $$;
rollback;
