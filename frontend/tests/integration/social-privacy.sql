-- Use disposable fixtures. The test's changes are rolled back.
begin;
do $test$
declare
  viewer uuid:='10000000-0000-4000-8000-000000000001';
  author uuid:='10000000-0000-4000-8000-000000000002';
  third uuid:='10000000-0000-4000-8000-000000000003';
  peer jsonb:=jsonb_build_object('id',author);
  aid uuid:='40000000-0000-4000-8000-000000000010';
  activity jsonb:=jsonb_build_object('id',aid);
  gid uuid;
  invitation jsonb;
  story jsonb;
  blocks jsonb;
  own_revision bigint;
  unrelated timestamptz;
  t timestamptz:=app_private.clock();
begin
  assert not has_table_privilege('authenticated','app_private.contact_blocks','SELECT');
  assert not has_function_privilege('authenticated','app_private.contact_digest(text)','EXECUTE');
  assert not has_function_privilege('anon','public.social_story(text,jsonb)','EXECUTE');
  assert app_private.normalize_contact_phone('010 1234-5678')='+821012345678';
  assert app_private.normalize_contact_phone('+82 (10) 1234-5678')='+821012345678';
  assert app_private.normalize_contact_phone('02 abc') is null;

  perform set_config('request.jwt.claim.sub',viewer::text,true);
  assert public.discovery_preferences('get')='{"ageTolerance":3,"maxTravelMinutes":90}';
  assert app_private.eligible(viewer,author);
  perform public.discovery_preferences('set','{"ageTolerance":0,"maxTravelMinutes":90}');
  assert not app_private.ages_compatible(viewer,author);
  perform public.discovery_preferences('set','{"ageTolerance":10,"maxTravelMinutes":180}');
  assert app_private.ages_compatible(viewer,author);
  begin
    perform public.discovery_preferences('set','{"ageTolerance":11,"maxTravelMinutes":181}');
    raise assert_failure using message='invalid recommendation preferences accepted';
  exception when raise_exception then null;
  end;
  perform public.social_profile('set_lifestyle','{"key":"budget","value":"10to30","public":false}');
  perform public.experience_catalog_write('save',activity);
  gid:=(public.app_command('create_group',
    jsonb_build_object('name','V6.1 초대 검증','invitees',array[author,third]))->>'id')::uuid;
  invitation:=jsonb_build_object('groupId',gid);
  begin
    perform public.social_story('set','{"text":"새 이야기","scope":"all"}');
    raise assert_failure using message='E viewer posted a story';
  exception when raise_exception then null;
  end;

  perform set_config('request.jwt.claim.sub',author::text,true);
  perform public.social_profile('set_lifestyle','{"key":"budget","value":"10to30","public":true}');
  perform public.social_profile('set_lifestyle','{"key":"smoke","value":"no","public":false}');
  assert public.social_profile('mine')->'trust'->'rate'='null';
  perform public.experience_catalog_write('unsave',activity);
  perform public.experience_catalog_write('save',activity||'{"publicInterest":true}');
  -- A cleared browser story keeps its original expiry. Start this expiry check with a new story.
  delete from app_private.social_stories where user_id=author;
  story:=public.social_story('set','{"text":"산책 같이 갈래요?","scope":"new"}')->'story';
  assert (story->>'expiresAt')::timestamptz=t+interval '24 hours';
  assert (public.social_story('set','{"text":"커피도 좋아요","scope":"all"}')->'story'->>'expiresAt')=story->>'expiresAt';
  begin
    perform public.social_story('set',jsonb_build_object('text',repeat('가',81),'scope','all'));
    raise assert_failure using message='long story accepted';
  exception when raise_exception then null;
  end;
  begin
    perform public.social_story('set','{"text":"가상길 100","scope":"all"}');
    raise assert_failure using message='street address accepted';
  exception when raise_exception then null;
  end;
  perform public.app_command('social_preferences','{"mode":"E"}');
  perform set_config('request.jwt.claim.sub',viewer::text,true);
  assert public.social_story('view',peer) is null;
  perform set_config('request.jwt.claim.sub',author::text,true);
  perform public.app_command('social_preferences','{"mode":"I","acceptingInvites":true}');
  perform set_config('request.jwt.claim.sub',viewer::text,true);
  assert public.social_story('view',peer)->>'id'=story->>'id';
  assert public.social_profile('view',peer)->'lifestyle'='[{"key":"budget","value":"10to30","common":true}]';
  assert public.social_profile('wishlist',peer)->'items' @> jsonb_build_array(jsonb_build_object('id',aid,'common',true));
  perform public.social_story('report',peer||jsonb_build_object('storyId',story->>'id','category','스팸'));
  perform public.social_story('report',peer||jsonb_build_object('storyId',story->>'id','category','스팸'));
  assert (select count(*) from app_private.story_report_evidence where reporter=viewer and story_id=(story->>'id')::uuid)=1;
  assert not (public.app_query('profile',peer)?'phone');

  own_revision:=coalesce((select r.revision from public.discovery_revisions r where r.viewer=auth.uid()),0);
  blocks:=public.contact_privacy('add','{"phone":"+1 (202) 555-0102"}');
  assert blocks->>'available'='true' and blocks->'entries'->0->>'suffix'='02';
  assert not (blocks::text like '%555%' or blocks::text like '%matched%');
  assert public.contact_privacy('add','{"phone":"+1 202 555 0102"}')=blocks;
  assert (select r.revision from public.discovery_revisions r where r.viewer=auth.uid())=own_revision+1;
  assert public.app_query('profile',peer) is null and public.social_profile('view',peer) is null;
  assert public.social_profile('wishlist',peer) is null and public.social_story('view',peer) is null;
  assert not public.friend_discovery('new')->'people' @> jsonb_build_array(peer);
  perform set_config('request.jwt.claim.sub',author::text,true);
  assert app_private.discovery_blocked(author,viewer);
  assert public.app_query('invites')='[]';
  begin
    perform public.app_command('accept_invite',invitation);
    raise assert_failure using message='blocked invite acceptance';
  exception when raise_exception then null;
  end;
  perform set_config('request.jwt.claim.sub',viewer::text,true);
  perform public.contact_privacy('remove',jsonb_build_object('id',blocks->'entries'->0->>'id'));
  assert (select r.revision from public.discovery_revisions r where r.viewer=auth.uid())=own_revision+2;
  assert not app_private.discovery_blocked(viewer,author) and public.social_story('view',peer) is not null;

  select expires_at into unrelated from public.transit_time_cache where from_id=viewer and to_id=third;
  update public.transit_time_cache set expires_at=t-interval '1 second' where from_id=viewer and to_id=author;
  perform set_config('request.jwt.claim.sub',author::text,true);
  assert public.app_query('invites')->0->>'routeState'='unavailable';
  assert public.invite_readiness('refresh',invitation)='{"state":"ready"}';
  assert (select expires_at from public.transit_time_cache where from_id=viewer and to_id=third)=unrelated;
  perform public.app_command('accept_invite',invitation);
  assert app_private.member(author,gid);
  perform public.experience_catalog_write('interest',activity||'{"enabled":false}');
  perform public.social_story('clear');
  perform public.social_profile('set_lifestyle','{"key":"budget","value":null}');
  perform set_config('request.jwt.claim.sub',viewer::text,true);
  assert public.social_profile('view',peer)->'lifestyle'='[]';
  assert public.social_profile('wishlist',peer)->'items'='[]' and public.social_story('view',peer) is null;

  delete from app_private.local_fixture_authorization;
  update public.identity_verifications set provider='test-id' where user_id=viewer;
  update public.face_verifications set provider='test-face' where user_id=viewer;
  assert public.contact_privacy('get')->>'available'='false';
  begin
    perform public.contact_privacy('add','{"phone":"+12025550102"}');
    raise assert_failure using message='production contact block accepted without verified phone';
  exception when raise_exception then null;
  end;
end $test$;
rollback;

begin;
do $test$
declare
  viewer uuid:='10000000-0000-4000-8000-000000000001';
  author uuid:='10000000-0000-4000-8000-000000000002';
  gid uuid;
  mid uuid;
  did uuid;
  i int;
  t timestamptz:=app_private.clock();
  starts timestamptz;
  trust jsonb;
begin
  perform set_config('request.jwt.claim.sub',author::text,true);
  select group_id into gid from public.meetings where id='30000000-0000-4000-8000-000000000004';
  trust:=public.social_profile('mine')->'trust';
  assert trust @> '{"meetings":1,"repeats":0,"rate":null,"recent":true}';
  for i in 1..7 loop
    mid:=gen_random_uuid();
    starts:=t-make_interval(hours=>i+1);
    insert into public.meetings(id,group_id,proposer,title,place,address,point,created_at,starts_at,status,verified_at,closed_at,deposit_amount)
    values(mid,gid,viewer,'신뢰 지표 검증','가상 카페','가상 지역',app_private.points(126.92,37.56),starts-interval '1 day',
      starts,case when i=7 then 'CANCELLED' when i<=3 then 'VERIFIED' else 'CLOSED' end,
      case when i<=3 then starts end,starts+interval '1 hour',5000);
    insert into public.meeting_participants values(mid,author,1,
      case when i<=3 then 'CHECKED_IN' when i=5 then 'REVIEW' else 'NO_SHOW' end);
    insert into public.deposits(meeting_id,user_id,version,amount,status)
    values(mid,author,1,5000,case when i<=3 then 'REFUNDED' when i=5 then 'UNDER_REVIEW' else 'FORFEITED' end) returning id into did;
    if i<=3 then
      insert into public.meeting_participants values(mid,viewer,1,'CHECKED_IN');
      insert into public.meeting_checkins(meeting_id,user_id,version,checked_at)
      values(mid,author,1,starts),(mid,viewer,1,starts);
    end if;
    if i=6 then
      insert into public.disputes(deposit_id,user_id,reason,created_at) values(did,author,'검토 중인 테스트 약속',t);
    end if;
  end loop;
  trust:=public.social_profile('mine')->'trust';
  assert trust @> '{"meetings":4,"repeats":3,"rate":80,"recent":true}', trust::text;
  assert not has_function_privilege('authenticated','app_private.verified_trust(uuid)','EXECUTE');
end $test$;
rollback;
