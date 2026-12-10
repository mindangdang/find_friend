begin;
do $$
declare
  roster constant uuid[]:=array[
    '10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002',
    '10000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000004'
  ]::uuid[];
  gid uuid; mid uuid; uid uuid; one uuid; two uuid; first_slot timestamptz;
  before_vote jsonb; after_vote jsonb; request jsonb; index int;
begin
  assert app_private.mock() and exists(select 1 from app_private.local_fixture_authorization), 'Disposable fixtures required';
  assert not exists(select 1 from app_private.friend_group_queue q where q.uid=any(roster)), 'Run before the group fixture';
  update public.profiles set gender='여성' where user_id=roster[1] and gender='미공개';
  insert into public.groups(name,description,status,created_at,activated_at)
    values('첫 활동 검사','격리된 로컬 검사','ACTIVE',app_private.clock(),app_private.clock()) returning id into gid;
  insert into public.group_members(group_id,user_id,joined_at)
    select gid,member,app_private.clock() from unnest(roster) v(member);
  insert into app_private.friend_group_matches(activation_v113) values(true) returning id into mid;
  for index in 1..cardinality(roster) loop
    uid:=roster[index];
    insert into app_private.friend_group_queue(uid,state,match,min_age,max_age,km,schedule,occupation,purpose,budget,
      share_basics,share_photo,disclosure_at,interests)
    values(uid,'ACTIVE',mid,19,40,10,array['WEEKEND',(array[
      'WEEKDAY_MORNING','WEEKDAY_LUNCH','WEEKDAY_AFTERNOON','WEEKDAY_EVENING'])[index]],
      'student','study',8000,true,true,app_private.clock(),array['coffee']);
  end loop;
  update app_private.friend_group_matches set room=gid,state='ACTIVE' where id=mid;
  assert (select count(*)=3 and count(distinct a.system_template)=3 from app_private.friend_group_activities a where a.room=gid),
    'One shared set of three candidates';
  assert not exists(select 1 from app_private.friend_group_activities a where a.room=gid and (
    a.proposer is not null or a.peer is not null or not a.deposit_required or a.minimum<>3 or a.chosen is not null
    or extract(isodow from a.options[1] at time zone 'Asia/Seoul') not in (6,7)
    or a.options[1]<=app_private.clock() or a.venue not like '%최종 장소 선택 필요%')),
    'Unassigned proposer, weekend availability, future date and indicative public venue';
  select a.id,a.options[1] into one,first_slot from app_private.friend_group_activities a
    where a.room=gid and a.system_template='cafe-study';
  select a.id into two from app_private.friend_group_activities a where a.room=gid and a.id<>one limit 1;
  assert one is not null and two is not null, 'Common coffee and study preference affects candidate ranking';
  update app_private.friend_group_matches set state='ACTIVE' where id=mid;
  assert (select count(*)=3 from app_private.friend_group_activities a where a.room=gid);
  assert (select count(*)=1 from public.audit_logs where event='friend_group_first_activity_recommended' and entity=gid);

  perform set_config('request.jwt.claim.sub',roster[1]::text,true);
  request:=jsonb_build_object('room',gid,'id',one,'choices',jsonb_build_array(1));
  begin
    perform public.friend_activity('list',request);
    raise exception 'Premature access to the activity list';
  exception when raise_exception then
    assert SQLERRM like '%그룹원 소개를 먼저%';
  end;
  begin
    perform public.friend_program('share',request);
    raise exception 'Premature program sharing';
  exception when raise_exception then
    assert SQLERRM like '%그룹원 소개를 먼저%';
  end;
  update app_private.friend_group_queue q set intro_seen=array_remove(roster,q.uid) where q.match=mid;
  before_vote:=public.friend_activity('list',request);
  perform set_config('request.jwt.claim.sub',roster[2]::text,true);
  assert public.friend_activity('list',request)=before_vote, 'Every member gets the same persisted candidates';

  perform public.friend_activity('vote',request);
  perform public.friend_activity('vote',request);
  perform public.friend_activity('vote',request||jsonb_build_object('id',two));
  perform public.friend_activity('vote',request||'{"choices":[]}'::jsonb);
  assert (select count(*)=1 from app_private.friend_points where owner=roster[2] and dedupe='first-activity-vote:'||gid),
    'Only one point entry across repeated votes, toggles and multiple candidates';
  assert (select count(*)=1 from public.audit_logs
    where actor=roster[2] and event='friend_group_first_activity_voted' and entity=gid);
  assert not exists(select 1 from app_private.v7_proposals p join app_private.friend_group_activities a on a.id=p.friend_activity where a.room=gid),
    'Voting cannot create a deposit commitment';
  after_vote:=public.friend_activity('list',request);
  assert (select count(*)=1 from jsonb_array_elements(after_vote) v(item) where item->'choices'='[1]'),
    'Changing one candidate leaves the other vote intact';
  assert (select count(*)=1 from jsonb_array_elements(after_vote) v(item) where item->'votes'='[1]');

  update app_private.friend_group_queue q set intro_seen='{}' where q.uid=roster[2];
  perform set_config('request.jwt.claim.sub',roster[1]::text,true);
  after_vote:=public.friend_activity('list',request);
  assert not exists(select 1 from jsonb_array_elements(after_vote) v(item) where item->'votes'<>'[0]'),
    'Ballots from peers who no longer satisfy the intro gate are excluded from quorum totals';
  update app_private.friend_group_queue q set intro_seen=array_remove(roster,q.uid) where q.uid=roster[2];
  perform set_config('request.jwt.claim.sub',roster[2]::text,true);

  begin
    perform public.friend_activity('confirm',request||'{"option":1,"twoPerson":true}'::jsonb);
    raise exception 'Activity committed with a single voter';
  exception when raise_exception then
    assert SQLERRM like '%최소 인원%';
  end;
  update app_private.runtime set test_now=first_slot+interval '1 minute' where singleton;
  begin
    perform public.friend_activity('vote',request);
    raise exception 'Expired candidate accepted a vote';
  exception when raise_exception then
    assert SQLERRM like '%지난 활동 후보%';
  end;
end $$;
rollback;
