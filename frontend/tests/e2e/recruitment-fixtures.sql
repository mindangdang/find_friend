-- Browser-only initial conditions on a disposable stack.
begin;
do $$
declare
  c timestamptz:=app_private.clock();
  host constant uuid:='10000000-0000-4000-8000-000000000001';
  seoyun constant uuid:='10000000-0000-4000-8000-000000000002';
  junho constant uuid:='10000000-0000-4000-8000-000000000003';
  harin constant uuid:='10000000-0000-4000-8000-000000000004';
  success constant uuid:='20000000-0000-4000-8000-000000000621';
  blocked constant uuid:='20000000-0000-4000-8000-000000000622';
  mid constant uuid:='30000000-0000-4000-8000-000000000621';
  gid uuid;
  uid uuid;
begin
  assert app_private.mock() and exists(select 1 from app_private.local_fixture_authorization), 'Disposable development fixtures required';
  assert not exists(select 1 from public.groups where id in (success,blocked)), 'Start from a fresh disposable seed';
  insert into public.groups(id,creator,name,description,status,created_at,activated_at,deadline,first_verified_at)
  values(success,host,'퇴근 후 동네 식사 모임','동네에서 함께 가볍게 저녁을 먹어요.','VERIFIED',
      c-interval '4 days',c-interval '4 days',c+interval '10 days',c-interval '2 days'),
    (blocked,host,'주말 동네 식사 모임','주말에 새로운 동네 식당을 찾아요.','ACTIVE',
      c-interval '4 days',c-interval '4 days',c+interval '10 days',null);
  insert into public.group_members(group_id,user_id,joined_at)
    select success,u,c-interval '4 days' from unnest(array[host,junho,harin]) u
    union all select blocked,u,c-interval '4 days' from unnest(array[host,seoyun,harin]) u;
  insert into public.meetings(id,group_id,proposer,title,place,address,point,created_at,starts_at,status,verified_at,closed_at,deposit_amount)
  select mid,success,host,'첫 동네 저녁 모임',place,address,point,c-interval '3 days',c-interval '2 days',
    status,c-interval '2 days',c-interval '2 days'+interval '1 hour',deposit_amount
    from public.meetings where id='30000000-0000-4000-8000-000000000004';
  insert into public.meeting_participants(meeting_id,user_id,version,state)
    select mid,u,1,'CHECKED_IN' from unnest(array[host,junho,harin]) u;
  perform app_private.system_message(success,'기존 그룹 대화 확인용 기록');
  insert into app_private.v7_preferences(user_id,discoverable)
  values(host,true) on conflict(user_id) do update set discoverable=excluded.discoverable;
  foreach uid in array array[seoyun,junho,harin] loop
    perform set_config('request.jwt.claim.sub',uid::text,true);
    perform public.universal_intent('save','{"input":{"title":"가볍게 저녁 먹기","activities":[{"id":"meal"}],"method":"offline",
      "status":"active","scope":"new","purpose":"companion","intensity":2,"publication":"now"}}');
  end loop;
  foreach gid in array array[success,blocked] loop
    for uid in select user_id from public.group_members where group_id=gid loop
      perform set_config('request.jwt.claim.sub',uid::text,true);
      perform public.group_recruitment('consent',jsonb_build_object('groupId',gid,'agreed',true));
    end loop;
    perform set_config('request.jwt.claim.sub',host::text,true);
    perform public.group_recruitment('settings',jsonb_build_object('groupId',gid,'status','OPEN',
      'activityIds',array['meal'],'area','마포구','frequency','once'));
  end loop;
end $$;
commit;
