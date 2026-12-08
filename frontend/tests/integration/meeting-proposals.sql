do $$
declare
  a uuid:='10000000-0000-4000-8000-000000000001';
  b uuid:='10000000-0000-4000-8000-000000000002';
  c uuid:='10000000-0000-4000-8000-000000000003';
  d uuid:='10000000-0000-4000-8000-000000000004';
  e uuid:='10000000-0000-4000-8000-000000000099';
  uid uuid;
  prior_version int;
  starts timestamptz:=date_trunc('day',app_private.clock() at time zone 'Asia/Seoul') at time zone 'Asia/Seoul'
    +interval '1 day 13 hours';
  terms jsonb;
  card jsonb;
  original jsonb;
  key jsonb;
  nonce text;
  pid uuid;
  gid uuid;
  legacy_group constant uuid:='20000000-0000-4000-8000-000000000004';
  legacy_meeting uuid;
  legacy_lightning uuid;
  base_count int:=(select count(*) from public.groups);
begin
  perform set_config('request.jwt.claim.sub',a::text,true);
  assert exists(select 1 from jsonb_array_elements(public.v7_discovery('search','{"activity":"coffee"}')) q
    where q->>'id'=b::text and q->>'matched'='true'), 'Publication did not appear';
  assert jsonb_array_length(public.v7_proposal('search','{"activity":"coffee","purpose":"friend"}')->'combinations')
    between 1 and 5, 'Expected bounded compatible combinations';
  terms:=jsonb_build_object('activity','coffee','purpose','friend','venueId','mangwon','startsAt',starts,
    'endsAt',starts+interval '60 minutes','budget',0,'open',false,'people',array[b,c],'requestId',gen_random_uuid());
  original:=public.v7_proposal('create',terms);
  pid:=(original->>'id')::uuid;
  assert original->>'status'='PROPOSED' and original->>'joined'='1' and original->>'venueId'='mangwon';
  assert public.v7_proposal('create',terms)->>'id'=pid::text, 'Duplicate request created a second proposal';
  assert (select count(*) from public.groups)=base_count, 'Proposal created a legacy group';
  key:=jsonb_build_object('id',pid);
  perform set_config('request.jwt.claim.sub',e::text,true);
  begin
    perform public.v7_proposal('detail',key);
    raise exception 'Inactive actor found a proposal' using errcode='XX000';
  exception when raise_exception then null; end;
  perform set_config('request.jwt.claim.sub',d::text,true);
  assert public.v7_proposal('detail',key) is null, 'Outsider saw proposal';
  begin
    perform public.v7_proposal('chat',key);
    raise exception 'Outsider saw chat' using errcode='XX000';
  exception when raise_exception then null; end;
  perform set_config('request.jwt.claim.sub',d::text,true);
  perform public.v7_discovery('preferences','{"discoverable":false,"otherActivities":false}');
  perform set_config('request.jwt.claim.sub',a::text,true);
  assert public.v7_discovery('profile',jsonb_build_object('person',d)) is null, 'Visibility opt-out ignored';
  assert original->>'depositAmount'='0', 'Free V7 proposals unexpectedly require a deposit';
  update app_private.v7_policy set mock_deposit_amount=5000;
  original:=public.v7_proposal('create',terms||jsonb_build_object('requestId',gen_random_uuid()));
  pid:=(original->>'id')::uuid;
  key:=jsonb_build_object('id',pid);
  assert original->>'depositAmount'='5000' and original->>'myDeposit' is null;
  foreach uid in array array[b,c] loop
    perform set_config('request.jwt.claim.sub',uid::text,true);
    card:=public.v7_proposal('detail',key);
    assert card->>'canChat'='false' and card->>'myStatus'='INVITED';
    perform public.v7_proposal('accept',key||jsonb_build_object('version',card->'version'));
  end loop;
  perform set_config('request.jwt.claim.sub',a::text,true);
  card:=public.v7_proposal('detail',key);
  perform public.v7_proposal('send',key||jsonb_build_object('version',card->'version','text','공원에서 만나요'));
  assert jsonb_array_length(public.v7_proposal('chat',key))=1;
  card:=public.v7_proposal('freeze',key||jsonb_build_object('version',card->'version'));
  key:=key||jsonb_build_object('version',card->'version','agreed',true);
  begin
    perform public.v7_proposal('consent',key);
    raise exception 'Mock deposit skipped' using errcode='XX000';
  exception when raise_exception then null; end;
  assert public.v7_proposal('mock_deposit',key)->>'myDeposit'='HELD';
  perform public.v7_proposal('mock_deposit',key);
  prior_version:=(card->>'version')::int;
  assert (select count(*) from app_private.v7_mock_deposits where proposal_id=pid and version=prior_version)=1;
  perform public.v7_proposal('consent',key);
  card:=public.v7_proposal('edit',terms||key||'{"budget":1000}');
  assert card->>'myConsent'='false' and card->>'budget'='1000';
  assert card->>'myDeposit' is null and (select refunded_at from app_private.v7_mock_deposits
    where proposal_id=pid and user_id=a and version=prior_version) is not null, 'Changed terms did not refund first deposit';
  assert jsonb_array_length(public.v7_proposal('chat',key))=0, 'Previous roster version chat leaked';
  begin
    perform public.v7_proposal('consent',key);
    raise exception 'Stale version was accepted' using errcode='XX000';
  exception when raise_exception then null; end;
  card:=public.v7_proposal('freeze',key||jsonb_build_object('version',card->'version'));
  key:=key||jsonb_build_object('version',card->'version');
  foreach uid in array array[a,b,c] loop
    perform set_config('request.jwt.claim.sub',uid::text,true);
    if uid=c then
      insert into public.user_blocks(blocker,blocked) values(c,b) on conflict do nothing;
      assert public.v7_proposal('detail',key)->>'status'='INVALIDATED', 'Block did not hide invalidated roster';
      begin
        perform public.v7_proposal('consent',key);
        raise exception 'Blocked person consented' using errcode='XX000';
      exception when raise_exception then null; end;
      delete from public.user_blocks where blocker=c and blocked=b;
    end if;
    perform public.v7_proposal('mock_deposit',key);
    card:=public.v7_proposal('consent',key);
    assert card->>'status'=case when uid=c then 'CONFIRMED' else 'CONSENT_PENDING' end;
  end loop;
  perform set_config('request.jwt.claim.sub',a::text,true);
  begin
    perform public.v7_proposal('create',terms||jsonb_build_object('requestId',gen_random_uuid()));
    raise exception 'Conflicting appointment accepted' using errcode='XX000';
  exception when raise_exception then null; end;

  insert into public.meetings(group_id,proposer,title,place,address,point,created_at,starts_at,status,deposit_amount)
  values(legacy_group,a,'겹치는 정규 약속','공개 장소','가상 주소',app_private.points(126.8959,37.5539),
    app_private.clock(),starts,'FUNDING',5000) returning id into legacy_meeting;
  foreach uid in array array[a,b,c] loop
    perform set_config('request.jwt.claim.sub',uid::text,true);
    perform public.app_command('attend',jsonb_build_object('meetingId',legacy_meeting,'version',1,'consent',true));
    if uid<>c then
      assert public.app_command('pay',jsonb_build_object('meetingId',legacy_meeting,'version',1,'key',gen_random_uuid()))->>'status'='HELD';
    end if;
  end loop;
  begin
    perform public.app_command('pay',jsonb_build_object('meetingId',legacy_meeting,'version',1,'key',gen_random_uuid()));
    raise exception 'Legacy confirmation overlapped V7' using errcode='XX000';
  exception when raise_exception then assert sqlerrm like '같은 시간에 확정된 약속%'; end;
  assert (select status from public.deposits where meeting_id=legacy_meeting and user_id=c)='UNPAID';
  assert (select status from public.meetings where id=legacy_meeting)='FUNDING';

  insert into app_private.lightning_meetings(group_id,host,request_id,activity,venue_id,venue,address,cost,starts_at,respond_by,created_at)
  select legacy_group,a,gen_random_uuid(),'coffee',id,name,address,0,starts,starts-interval '30 minutes',app_private.clock()
    from app_private.lightning_venues where enabled order by id limit 1 returning id into legacy_lightning;
  insert into app_private.lightning_invitations(meeting_id,recipient,updated_at)
  values(legacy_lightning,d,app_private.clock());
  perform set_config('request.jwt.claim.sub',d::text,true);
  begin
    perform public.lightning_write('accept',jsonb_build_object('id',legacy_lightning,'version',1));
    raise exception 'Lightning host confirmation overlapped V7' using errcode='XX000';
  exception when raise_exception then assert sqlerrm like '같은 시간에 확정된 약속%'; end;
  assert (select status from app_private.lightning_invitations where meeting_id=legacy_lightning and recipient=d)='INVITED';

  update app_private.runtime set test_now=starts;
  foreach uid in array array[a,b,c] loop
    perform set_config('request.jwt.claim.sub',uid::text,true);
    nonce:=public.v7_proposal('challenge',key)->>'nonce';
    if uid=a then
      assert public.v7_proposal('checkin',key||jsonb_build_object('nonce',nonce,'measuredAt',clock_timestamp(),
        'lat',35,'lon',126.8959,'accuracy',8))->>'status'='RETRY';
      nonce:=public.v7_proposal('challenge',key)->>'nonce';
    end if;
    assert public.v7_proposal('checkin',key||jsonb_build_object('nonce',nonce,'measuredAt',clock_timestamp(),
      'lat',37.5539,'lon',126.8959,'accuracy',8))->>'status'='CHECKED_IN';
    assert public.v7_proposal('detail',key)->>'myDeposit'='REFUNDED';
  end loop;
  update app_private.runtime set test_now=starts+interval '4 hours';
  assert public.v7_proposal('detail',key)->>'status'='COMPLETED';
  assert public.v7_proposal('detail',key)->>'verified'='true';
  perform set_config('request.jwt.claim.sub',d::text,true);
  assert not exists(select 1 from jsonb_array_elements(public.v7_relationship('list')) q where q->>'id'=c::text);
  assert public.v7_relationship('group',key) is null;
  perform set_config('request.jwt.claim.sub',a::text,true);
  assert exists(select 1 from jsonb_array_elements(public.v7_relationship('interest',jsonb_build_object('peer',c,'enabled',true))) q
    where q->>'id'=c::text and q->>'mutual'='false');
  perform set_config('request.jwt.claim.sub',c::text,true);
  assert exists(select 1 from jsonb_array_elements(public.v7_relationship('interest',jsonb_build_object('peer',a,'enabled',true))) q
    where q->>'id'=a::text and q->>'mutual'='true');
  foreach uid in array array[a,b,c] loop
    perform set_config('request.jwt.claim.sub',uid::text,true);
    gid:=(public.v7_relationship('group_interest',key||'{"enabled":true}')->>'groupId')::uuid;
    assert ((gid is not null)=(uid=c)), 'A group formed before everyone opted in';
  end loop;
  assert app_private.met_in_group(a,c,gid), 'New group cannot use the verified relationship';
end $$;
