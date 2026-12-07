do $$
declare
  t timestamptz:=app_private.clock();
  uid uuid;
  iid uuid;
  actors uuid[]:=array[
    '10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002',
    '10000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000004']::uuid[];
begin
  assert app_private.mock() and exists(select 1 from app_private.local_fixture_authorization), 'Disposable fixtures required';
  foreach uid in array actors loop
    perform set_config('request.jwt.claim.sub',uid::text,true);
    perform public.v7_discovery('preferences','{"discoverable":true,"otherActivities":true}');
    perform app_private.mock_transit_routing(uid);
    insert into app_private.user_intents(id,user_id,title,purpose,method,combination,timezone,availability,schedule_condition,
      frequency,frequency_condition,intensity,scope,status,starts_at,expires_at,updated_at,min_people,max_people)
    values(('70000000-0000-4000-8000-'||right(uid::text,12))::uuid,uid,'이웃과 커피 산책','friend','offline','all','Asia/Seoul',
      (select jsonb_agg(jsonb_build_object('weekday',extract(isodow from day)::int,'startTime','09:00','endTime','23:00'))
        from generate_series((t at time zone 'Asia/Seoul')::date::timestamp,
          (t at time zone 'Asia/Seoul')::date::timestamp+interval '5 days',interval '1 day') day),
      'required','once','unknown',2,'all','active',t,t+interval '13 days',t,3,4) on conflict(id) do update
      set availability=excluded.availability,starts_at=excluded.starts_at,expires_at=excluded.expires_at returning id into iid;
    insert into app_private.user_intent_activities(intent_id,position,activity_id) values(iid,1,'coffee') on conflict do nothing;
  end loop;
end $$;
