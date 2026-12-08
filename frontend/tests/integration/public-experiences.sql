-- Run after the existing local fixtures in an isolated Supabase database.
begin;
set local role anon;
do $$
begin
  if public.v7_market('catalog') <> '{"campaigns":[],"cells":[]}'::jsonb then
    raise exception 'Fresh stack unexpectedly advertises supply';
  end if;
  if has_function_privilege('public.v7_market_metrics(date)','EXECUTE') then
    raise exception 'Anonymous market metrics access';
  end if;
  begin
    perform public.v7_market('ops_catalog');
    raise exception using errcode='XX000',message='Anonymous operator access';
  exception when raise_exception then null;
  end;
end $$;
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000002',true);
do $$
begin
  if public.v7_market('cohort') is not distinct from 'null'::jsonb then null;
  else raise exception 'Automatically started the experiment';
  end if;
  begin
    perform public.v7_market('ops_campaign','{"region":"seoul-northwest","activity":"coffee","slot":"weekend","enabled":true}');
    raise exception using errcode='XX000',message='Non-operator could change settings';
  exception when raise_exception then null;
  end;
end $$;

select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000030',true);
select public.v7_market('ops_campaign','{"region":"seoul-northwest","activity":"coffee","slot":"weekend","enabled":true}');
select public.v7_market('ops_experiment','{"enabled":true}');
reset role;

update public.private_user_data set social_mode='E' where user_id in (
  '10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002',
  '10000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000004',
  '10000000-0000-4000-8000-000000000005');
do $$
declare gid uuid; uid uuid; member_since timestamptz:=now();
begin
  for n in 1..6 loop
    uid:=('10000000-0000-4000-8000-'||lpad(least(n,5)::text,12,'0'))::uuid;
    gid:=('27000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid;
    insert into public.groups(id,creator,name,description,deadline) values(gid,uid,'fixture-group','fixture-note',now()+interval '2 days');
    insert into public.group_members(group_id,user_id,joined_at) values(gid,uid,member_since);
    insert into app_private.group_recruitment_settings(group_id,status,area,activity_ids) values(gid,'OPEN','마포구',array['coffee']);
    insert into app_private.group_recruitment_consent values(gid,uid,member_since);
  end loop;
end $$;

set local role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000030',true);
do $$
declare gid uuid;
begin
  for n in 1..4 loop
    gid:=('27000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid;
    perform public.v7_market('ops_supply',jsonb_build_object('region','seoul-northwest','activity','coffee','slot','weekend','groupId',gid));
  end loop;
end $$;
reset role;

set local role anon;
select set_config('request.jwt.claim.sub','',true);
do $$
begin
  if public.v7_market('catalog')->'cells'<>'[]'::jsonb then raise exception 'Published a small cell'; end if;
  perform public.v7_market('visit','{"event":"preview_viewed","visitor":"27000000-0000-4000-8000-000000000001"}');
  perform public.v7_market('visit','{"event":"preview_viewed","visitor":"27000000-0000-4000-8000-000000000001"}');
end $$;
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000030',true);
select public.v7_market('ops_supply','{"region":"seoul-northwest","activity":"coffee","slot":"weekend","groupId":"27000000-0000-4000-8000-000000000005"}');
select public.v7_market('ops_supply','{"region":"seoul-northwest","activity":"coffee","slot":"weekend","groupId":"27000000-0000-4000-8000-000000000006"}');
reset role;

set local role anon;
select set_config('request.jwt.claim.sub','',true);
do $$
begin
  if public.v7_market('catalog','{"groupId":"27000000-0000-4000-8000-000000000005"}')->'cells'
    <> '[{"region":"seoul-northwest","activity":"coffee","slot":"weekend","band":"5–9"}]'::jsonb then
    raise exception 'Public shape, threshold or grouped band incorrect';
  end if;
end $$;
reset role;

delete from app_private.group_recruitment_consent where group_id in (
  '27000000-0000-4000-8000-000000000005','27000000-0000-4000-8000-000000000006');
update public.private_user_data set age_tolerance=10,max_travel_minutes=180 where user_id in (
  '10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002',
  '10000000-0000-4000-8000-000000000006');
update public.private_user_data set social_mode='I',accepting_invites=true
  where user_id='10000000-0000-4000-8000-000000000002';
insert into public.group_members(group_id,user_id,joined_at) values(
  '27000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002',now());
insert into app_private.group_recruitment_consent values(
  '27000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002',now());
select app_private.mock_transit_routing('10000000-0000-4000-8000-000000000006');
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000002',true);
select public.universal_intent('save','{"input":{"activities":[{"id":"coffee"}],"purpose":"friend","status":"active","scope":"new","title":"커피 모임"}}');
set local role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000006',true);
do $$
declare assigned jsonb;
  cell constant jsonb:='{"region":"seoul-northwest","activity":"coffee","slot":"weekend"}';
begin
  if public.v7_market('catalog')->'cells'<>'[]'::jsonb then raise exception 'Published revoked consent'; end if;
  assigned:=public.v7_market('cohort');
  if coalesce(assigned->>'cohort','') not in ('A','B','C') or assigned<>public.v7_market('cohort') then
    raise exception 'Cohort is not stable';
  end if;
  perform public.v7_market('track','{"event":"people_browsed","entity":"ignored"}');
  perform public.v7_market('track','{"event":"people_browsed"}');
  perform public.v7_market('wait',cell);
  perform public.v7_market('wait',cell);
  if jsonb_array_length(public.v7_market('my_wait'))<>1 then raise exception 'Waitlist is not idempotent'; end if;
end $$;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000002',true);
do $$
begin
  if public.v7_market('my_wait')<>'[]'::jsonb then raise exception 'Found another account’s requests'; end if;
end $$;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000030',true);
do $$
declare queue jsonb:=public.v7_market('ops_catalog')->'queue';
begin
  if jsonb_array_length(queue)<>1 or queue->0 ? 'userId' or queue->0->>'canReview'<>'true' then
    raise exception 'Operator queue did not recognize an eligible private request';
  end if;
  perform public.v7_market('ops_review',jsonb_build_object('id',queue->0->>'id'));
  begin
    perform public.v7_market('ops_review',jsonb_build_object('id',queue->0->>'id'));
    raise exception using errcode='XX000',message='Review was repeated';
  exception when raise_exception then null;
  end;
end $$;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000006',true);
do $$
declare request jsonb:=public.v7_market('my_wait')->0;
begin
  if request->>'status'<>'READY' then raise exception 'Request did not become ready'; end if;
  perform public.v7_market('withdraw',jsonb_build_object('id',request->>'id'));
  if public.v7_market('my_wait')<>'[]'::jsonb then raise exception 'Request was not withdrawn'; end if;
end $$;
reset role;

do $$
begin
  if (select count(*) from app_private.v7_market_visits where event='preview_viewed')<>1
    or (select count(*) from public.audit_logs where event='v7_market_people_browsed' and entity is null)<>1 then
    raise exception 'Repeated telemetry was not deduplicated or exposed an entity';
  end if;
  if (select count(*) from public.notifications where user_id='10000000-0000-4000-8000-000000000006'
      and path='/try-together')<>1 then raise exception 'Operator review did not emit exactly one private notification'; end if;
end $$;

update app_private.runtime set mock=false;
set local role service_role;
select public.v7_market_metrics(date_trunc('month',now()-interval '3 months')::date) is not null as private_metrics_available;
reset role;
rollback;
