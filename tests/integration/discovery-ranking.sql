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
