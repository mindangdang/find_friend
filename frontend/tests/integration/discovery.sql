-- Run against the disposable local stack. All fixture changes roll back.
begin;
do $test$
declare
  host uuid:='10000000-0000-4000-8000-000000000001';
  first uuid:='10000000-0000-4000-8000-000000000002';
  second uuid:='10000000-0000-4000-8000-000000000003';
  additional uuid:='10000000-0000-4000-8000-000000000004';
  targets uuid[]:=array[first,second,'10000000-0000-4000-8000-000000000004',
    '10000000-0000-4000-8000-000000000007','10000000-0000-4000-8000-000000000008'];
  body jsonb:=jsonb_build_object('name','그룹 경로 검증','invitees',array[first,second]);
  added jsonb;
  job jsonb;
  created_group uuid;
  seen int:=0;
begin
  delete from app_private.local_fixture_authorization;
  update public.identity_verifications set provider='test-id' where user_id=host or user_id=any(targets);
  update public.face_verifications set provider='test-face' where user_id=host or user_id=any(targets);
  insert into app_private.kakao_transit_consent
    select id,now() from unnest(array[host]||targets) id;
  update public.private_user_data set max_travel_minutes=180 where user_id=any(array[host]||targets);
  update public.transit_time_cache set provider='kakao'
    where host in (from_id,to_id) and (from_id=any(targets) or to_id=any(targets));

  perform set_config('request.jwt.claim.sub',host::text,true);
  assert not app_private.mock(), 'fixture gate must be closed';
  assert public.group_preflight(body) = '{"state":"checking"}', 'Mock routes must not satisfy a real plan';
  assert public.group_preflight(body) = '{"state":"checking"}';
  assert (select count(*) from app_private.group_route_requests where owner_id=host)=1;
  begin
    perform public.app_command('create_group',body);
    raise assert_failure using message='allowed to bypass preflight';
  exception when raise_exception then
    assert sqlerrm like '%이동 시간%', sqlerrm;
  end;

  for job in select value from jsonb_array_elements(public.claim_kakao_routes(host)) loop
    assert (job->>'fromId')::uuid in (first,second) and (job->>'toId')::uuid in (first,second);
    assert public.kakao_route_current((job->>'fromId')::uuid,(job->>'toId')::uuid,
      (job->>'fromRevision')::uuid,(job->>'toRevision')::uuid,(job->>'leaseId')::uuid);
    assert public.store_kakao_route((job->>'fromId')::uuid,(job->>'toId')::uuid,
      (job->>'fromRevision')::uuid,(job->>'toRevision')::uuid,180,'OK',(job->>'leaseId')::uuid);
    assert not public.store_kakao_route((job->>'fromId')::uuid,(job->>'toId')::uuid,
      (job->>'fromRevision')::uuid,(job->>'toRevision')::uuid,181,'OK',(job->>'leaseId')::uuid);
    seen:=seen+1;
  end loop;
  assert seen=2, 'exactly the two selected directions are missing';
  assert public.claim_kakao_routes(host)='[]', 'fresh routes must not be charged twice';
  assert public.group_preflight(body) = '{"state":"ready"}', '180 minutes is inclusive';
  update public.transit_time_cache set minutes=181 where from_id=first and to_id=second;
  assert public.group_preflight(body) = '{"state":"too_far"}', 'either direction over the limit blocks the plan';
  update public.transit_time_cache set minutes=180,expires_at=now()-interval '1 minute' where from_id=first and to_id=second;
  assert public.group_preflight(body) = '{"state":"checking"}', 'expired direction needs refresh';
  update public.transit_time_cache set route_status='NO_ROUTE',minutes=null,expires_at=now()+interval '1 hour'
    where from_id=first and to_id=second;
  assert public.group_preflight(body) = '{"state":"unavailable"}';
  update public.transit_time_cache set route_status='OK',minutes=180 where from_id=first and to_id=second;

  created_group:=(public.app_command('create_group',body)->>'id')::uuid;
  perform set_config('request.jwt.claim.sub',first::text,true);
  perform public.app_command('accept_invite',jsonb_build_object('groupId',created_group));
  perform set_config('request.jwt.claim.sub',second::text,true);
  perform public.app_command('accept_invite',jsonb_build_object('groupId',created_group));
  perform set_config('request.jwt.claim.sub',host::text,true);
  assert app_private.member_count(created_group)=3;

  added:=jsonb_build_object('groupId',created_group,'invitees',array[additional]);
  assert public.group_preflight(added)='{"state":"checking"}', 'addition includes the other members';
  begin
    perform public.app_command('invite',jsonb_build_object('groupId',created_group,'userId',additional));
    raise assert_failure using message='added a friend without pair readiness';
  exception when raise_exception then
    assert sqlerrm like '%이동 시간%', sqlerrm;
  end;
  select value into job from jsonb_array_elements(public.claim_kakao_routes(host)) limit 1;
  assert job is not null, 'additional pair was not claimed';
  assert public.claim_kakao_routes()='[]', 'a second claim cannot duplicate the live lease';
  update public.user_locations set revision=gen_random_uuid() where user_id=(job->>'fromId')::uuid;
  assert not public.kakao_route_current((job->>'fromId')::uuid,(job->>'toId')::uuid,
    (job->>'fromRevision')::uuid,(job->>'toRevision')::uuid,(job->>'leaseId')::uuid);
  update public.transit_time_cache c set provider='kakao', route_status='OK', minutes=180,
    from_revision=a.revision,to_revision=b.revision
    from public.user_locations a,public.user_locations b
    where (a.user_id,b.user_id)=(c.from_id,c.to_id) and c.from_id=any(array[host]||targets) and c.to_id=any(array[host]||targets);
  assert public.group_preflight(added)='{"state":"ready"}';
  perform public.app_command('invite',jsonb_build_object('groupId',created_group,'userId',additional));

  body:=jsonb_build_object('name','여섯 명 모임','invitees',targets);
  assert public.group_preflight(body)='{"state":"ready"}';
  created_group:=(public.app_command('create_group',body)->>'id')::uuid;
  assert (select count(*) from public.group_invitations i where i.group_id=created_group)=5;
  perform public.app_command('social_preferences','{"mode":"I"}');
  perform set_config('request.jwt.claim.sub',first::text,true);
  perform public.app_command('accept_invite',jsonb_build_object('groupId',created_group));
  perform set_config('request.jwt.claim.sub',host::text,true);
  perform public.app_command('social_preferences','{"mode":"E"}');
  perform set_config('request.jwt.claim.sub',second::text,true);
  perform public.transit_consent('revoke');
  perform set_config('request.jwt.claim.sub',host::text,true);
  assert app_private.route_pair_state(first,second)='unavailable';
end $test$;
rollback;
begin;
do $test$
declare
  viewer_id uuid:='10000000-0000-4000-8000-000000000001';
  first_id uuid:='10000000-0000-4000-8000-000000000002';
  second_id uuid:='10000000-0000-4000-8000-000000000003';
  earlier_day date:=(app_private.clock() at time zone 'Asia/Seoul')::date-1;
  older_day date:=earlier_day-1;
  ranked uuid[];
begin
  delete from app_private.discovery_exposure;
  delete from app_private.meeting_intents;
  delete from app_private.activity_saves where user_id in (viewer_id,first_id,second_id);
  delete from public.user_interests where user_id in (first_id,second_id);
  update public.private_user_data set birth_date=(select birth_date from public.private_user_data where user_id=first_id)
    where user_id=second_id;
  update public.transit_time_cache set minutes=30
    where (from_id=viewer_id and to_id in (first_id,second_id)) or (to_id=viewer_id and from_id in (first_id,second_id));

  perform set_config('request.jwt.claim.sub',viewer_id::text,true);
  select array_agg((person->>'id')::uuid order by position) into ranked
    from jsonb_array_elements(public.friend_discovery('new')->'people') with ordinality as rows(person,position);
  assert first_id=any(ranked) and second_id=any(ranked) and array_position(ranked,first_id)<array_position(ranked,second_id),
    'Equivalent candidates start in deterministic order';

  insert into app_private.discovery_exposure(day,viewer,candidate,intensity)
  select earlier_day,user_id,first_id,0 from public.profiles where user_id not in (viewer_id,first_id,second_id) limit 14;
  select array_agg((person->>'id')::uuid order by position) into ranked
    from jsonb_array_elements(public.friend_discovery('new')->'people') with ordinality as rows(person,position);
  assert first_id=any(ranked) and second_id=any(ranked) and array_position(ranked,second_id)<array_position(ranked,first_id),
    'A repeatedly exposed candidate yields rank to an equivalent newcomer';

  delete from app_private.discovery_exposure;
  insert into app_private.discovery_exposure(day,viewer,candidate,intensity)
  values (earlier_day,viewer_id,first_id,0),(older_day,viewer_id,first_id,0),(older_day,first_id,second_id,0);
  select array_agg((person->>'id')::uuid order by position) into ranked
    from jsonb_array_elements(public.friend_discovery('new')->'people') with ordinality as rows(person,position);
  assert first_id=any(ranked) and second_id=any(ranked) and array_position(ranked,second_id)<array_position(ranked,first_id),
    'Recent overrepresentation adjusts the order without excluding either candidate';
end $test$;
rollback;
