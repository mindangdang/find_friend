-- Reuse the five documented fixture accounts. All changes roll back.
begin;
do $scenario$
<<fixture>>
declare
  host constant uuid:='10000000-0000-4000-8000-000000000001';
  first_friend constant uuid:='10000000-0000-4000-8000-000000000002';
  second_friend constant uuid:='10000000-0000-4000-8000-000000000003';
  third_friend constant uuid:='10000000-0000-4000-8000-000000000004';
  t timestamptz:=app_private.clock();
  venue_event constant uuid:='40000000-0000-4000-8000-000000000010';
  combination_activities constant jsonb:='[{"id":"cafe-study"},{"id":"cafe-tour"}]';
  base constant jsonb:='{"title":"검증용 카페 모임","status":"active","scope":"new","purpose":"hobby","intensity":3}';
  times jsonb:=jsonb_build_array(jsonb_build_object('start',t+interval '1 day','end',t+interval '1 day 2 hours'));
  primary_id uuid; secondary_id uuid; paused jsonb; input jsonb; search jsonb;
  command_body jsonb; people jsonb; entries jsonb; plan jsonb; group_id uuid; i int;
begin
  assert not has_table_privilege('authenticated','app_private.user_intents','SELECT');
  assert not has_table_privilege('authenticated','app_private.user_intent_activities','UPDATE');
  assert not has_function_privilege('anon','public.universal_intent(text,jsonb)','EXECUTE');
  assert app_private.intent_activity_score(array['cafe-study','cafe-tour'],array['cafe-study'],true,false,false,false)=0;
  assert app_private.intent_activity_score(array['cafe-study','cafe-tour'],array['cafe-study'],false,false,false,false)=1;
  assert app_private.intent_activity_score(array['cafe-study'],array['cafe-tour'],true,true,true,false) between .5 and .99;
  assert app_private.intent_activity_score(array['cafe-study'],array['running'],true,true,true,true)=0;
  delete from app_private.user_intents where user_id in (first_friend,second_friend,third_friend);
  delete from app_private.meeting_intents where user_id in (first_friend,second_friend,third_friend);
  update public.private_user_data set social_mode='I',accepting_invites=true where user_id in (first_friend,second_friend,third_friend);

  perform set_config('request.jwt.claim.sub',first_friend::text,true);
  input:=base||jsonb_build_object('activities',combination_activities,'scheduleCondition','required','availability',times,
    'frequency','weekly','frequencyCondition','required','durationMinutes',60,'publication','now');
  entries:=public.universal_intent('save',jsonb_build_object('input',input))->'intents';
  primary_id:=(entries#>>'{0,id}')::uuid;
  assert entries#>>'{0,status}'='active' and (entries#>>'{0,endsAt}')::timestamptz=t+interval '2 hours';
  perform public.experience_catalog_write('save',jsonb_build_object('id',venue_event));
  perform public.social_story('set','{"text":"주말에 카페에서 과제할까요?","scope":"new"}');
  assert jsonb_array_length(public.universal_intent('list')->'intents')=1;
  perform public.universal_intent('save',jsonb_build_object('input',base||jsonb_build_object(
    'title','나만 보는 일정','scope','private','activities','[{"label":"테스트 공예"}]'::jsonb,'eventId',venue_event)));
  assert exists(select 1 from app_private.user_intents where title='나만 보는 일정' and scope='private' and status='draft' and event_id is not null);

  perform set_config('request.jwt.claim.sub',second_friend::text,true);
  entries:=public.universal_intent('save',jsonb_build_object('input',input||'{"title":"검증용 다른 카페 모임","intensity":1}'))->'intents';
  secondary_id:=(entries#>>'{0,id}')::uuid;
  begin
    perform public.universal_intent('delete',jsonb_build_object('id',primary_id,'revision',1));
    raise assert_failure using message='changed another user intent';
  exception when raise_exception then null;
  end;
  assert not public.universal_intent('list')->'intents' @> jsonb_build_array(jsonb_build_object('id',primary_id));

  perform set_config('request.jwt.claim.sub',third_friend::text,true);
  perform public.universal_intent('save',jsonb_build_object('input',base||'{"activities":[{"id":"running"}],"title":"별개 달리기"}'));
  perform public.universal_intent('save',jsonb_build_object('input',base||'{"activities":[{"id":"cafe-tour"}],"title":"둘러보는 카페","allowSimilar":true}'));
  for i in 1..3 loop
    perform public.universal_intent('save',jsonb_build_object('input',base||jsonb_build_object('title','상한 확인 '||i,'activities','[{"id":"movie"}]'::jsonb)));
  end loop;
  begin
    perform public.universal_intent('save',jsonb_build_object('input',base||'{"activities":[{"id":"running"}]}'));
    raise assert_failure using message='active cap bypassed';
  exception when raise_exception then assert sqlerrm like '%최대 5개%';
  end;

  perform set_config('request.jwt.claim.sub',host::text,true);
  search:=jsonb_build_object('activities','[{"label":"카공"},{"id":"cafe-tour"}]'::jsonb,'combination','any',
    'frequency','weekly','frequencyCondition','required','scheduleCondition','flexible','purpose','hobby');
  people:=public.friend_discovery('new',jsonb_build_object('intent',search))->'people';
  assert people @> jsonb_build_array(jsonb_build_object('id',first_friend,'intents','[{"reason":"same_activity"}]'::jsonb));
  assert people @> jsonb_build_array(jsonb_build_object('id',second_friend));
  assert not people @> jsonb_build_array(jsonb_build_object('id',third_friend));
  assert jsonb_array_length(people)=(select count(distinct v->>'id') from jsonb_array_elements(people) v);
  assert not people::text like '%"availability"%' and not people::text like '%나만 보는 일정%';
  assert public.app_query('profile',jsonb_build_object('id',first_friend))->'intents' @> jsonb_build_array(jsonb_build_object('id',primary_id));
  assert not public.app_query('profile',jsonb_build_object('id',first_friend))::text like '%나만 보는 일정%';
  assert public.friend_discovery('new',jsonb_build_object('intent',search||'{"purpose":"study"}'))->'people'='[]';
  assert public.friend_discovery('new',jsonb_build_object('intent',search||'{"frequency":"once"}'))->'people'='[]';
  assert public.friend_discovery('new',jsonb_build_object('intent',search||'{"sameGender":true}'))->'people'='[]';
  begin
    perform public.friend_discovery('new',jsonb_build_object('intent',search||'{"method":"call"}'));
    raise assert_failure using message='disabled delivery method allowed';
  exception when raise_exception then null;
  end;

  command_body:=jsonb_build_object('invitees',jsonb_build_array(first_friend,second_friend),'name','V6.2 SQL 활동 그룹','intent',search);
  plan:=public.group_preflight(command_body);
  assert plan->>'state'='ready' and plan#>>'{intentPlan,label}' like '%카페%';
  assert (plan#>>'{intentPlan,startsAt}')::timestamptz=t+interval '1 day';
  assert app_private.intent_group_plan(host,array[host,first_friend,second_friend],
    app_private.intent_search_input(search||jsonb_build_object('scheduleCondition','required','availability',
      jsonb_build_array(jsonb_build_object('start',t+interval '2 days','end',t+interval '2 days 2 hours'))))) is null;
  group_id:=(public.app_command('create_group',command_body)->>'id')::uuid;
  assert public.app_query('group',jsonb_build_object('id',group_id))->>'intentTitle'=plan#>>'{intentPlan,label}';

  perform set_config('request.jwt.claim.sub',first_friend::text,true);
  assert public.app_query('invites') @> jsonb_build_array(jsonb_build_object('id',group_id,'intentTitle',plan#>>'{intentPlan,label}'));
  paused:=public.universal_intent('pause',jsonb_build_object('id',primary_id,'revision',1));
  assert paused->'intents' @> jsonb_build_array(jsonb_build_object('id',primary_id,'status','paused'));
  perform set_config('request.jwt.claim.sub',second_friend::text,true);
  begin
    perform public.app_command('accept_invite',jsonb_build_object('groupId',group_id));
    raise assert_failure using message='accepted after a member paused their intent';
  exception when raise_exception then assert sqlerrm like '%초대 이후%';
  end;
  assert exists(select 1 from public.group_invitations where group_invitations.group_id=fixture.group_id and invitee=second_friend and status='PENDING');

  perform set_config('request.jwt.claim.sub',first_friend::text,true);
  perform public.universal_intent('reactivate',jsonb_build_object('id',primary_id,'revision',2));
  perform public.app_command('accept_invite',jsonb_build_object('groupId',group_id));
  perform set_config('request.jwt.claim.sub',second_friend::text,true);
  perform public.app_command('accept_invite',jsonb_build_object('groupId',group_id));
  assert public.app_query('group',jsonb_build_object('id',group_id))->>'status'='ACTIVE';
  perform public.universal_intent('delete',jsonb_build_object('id',secondary_id,'revision',1));
  assert not exists(select 1 from app_private.user_intents where id=secondary_id);
  update app_private.user_intents set starts_at=t-interval '3 hours',expires_at=t-interval '1 hour' where id=primary_id;
  perform set_config('request.jwt.claim.sub',first_friend::text,true);
  assert public.universal_intent('list')->'intents' @> jsonb_build_array(jsonb_build_object('id',primary_id,'status','expired'));
  perform set_config('request.jwt.claim.sub',host::text,true);
  assert public.friend_discovery('new',jsonb_build_object('intent',search))->'people'='[]';
end
$scenario$;
rollback;
