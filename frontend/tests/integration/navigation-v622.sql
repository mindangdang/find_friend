-- Use the existing demo accounts. No fixture changes persist.
begin;
do $test$
declare
  viewer constant uuid:='10000000-0000-4000-8000-000000000001';
  author constant uuid:='10000000-0000-4000-8000-000000000002';
  t timestamptz:=app_private.clock();
  offer constant jsonb:='{"activities":[{"id":"cafe-study"}],"purpose":"study","status":"active","scope":"new","title":"통합 스토리와 별도인 카공"}';
  search jsonb:=app_private.intent_search_input('{"activities":[{"id":"cafe-study"}],"purpose":"study","method":"offline"}');
  quick jsonb:='{"kind":"MEETING_INTENT","scope":"new"}';
  story jsonb;
  replacement jsonb;
  blocked jsonb;
begin
  delete from app_private.social_stories where user_id=author;
  delete from app_private.meeting_intents where user_id=author;
  delete from app_private.availability_windows where user_id=author;
  update public.private_user_data set social_mode='I',accepting_invites=true where user_id=author;
  perform set_config('request.jwt.claim.sub',author::text,true);
  assert public.social_story('get')->'savedScope'='null'::jsonb;
  begin
    perform public.social_story('set','{"kind":"MEETING_INTENT"}');
    raise assert_failure using message='Published before first audience approval';
  exception when raise_exception then null;
  end;
  story:=public.social_story('set',quick)->'story';
  assert story->>'kind'='MEETING_INTENT' and story->>'intensity'='2';
  assert (story->>'expiresAt')::timestamptz=t+interval '24 hours';
  assert public.social_story('set',quick)->'story'=story;
  assert (select marker->>'storyId' from app_private.intents_for(viewer,author,'new'))=story->>'id';
  search:=search||jsonb_build_object('keys',app_private.intent_keys(search->'activities'));
  assert (select marker is null from app_private.intents_for(viewer,author,'new',search));
  begin
    perform public.social_story('set','{"kind":"BORED_NOW"}');
    raise assert_failure using message='Replaced an active story without confirmation';
  exception when raise_exception then null;
  end;
  replacement:=public.social_story('set',jsonb_build_object('kind','BORED_NOW','expectedStoryId',story->>'id'))->'story';
  assert replacement->>'id'<>story->>'id' and replacement->>'intensity'='3';
  assert (replacement->>'expiresAt')::timestamptz=t+interval '2 hours';
  begin
    perform public.social_story('clear',jsonb_build_object('expectedStoryId',story->>'id'));
    raise assert_failure using message='Removed a replacement using its predecessor ID';
  exception when raise_exception then null;
  end;
  perform public.universal_intent('save',jsonb_build_object('input',offer));
  assert (select cards @> '[{"title":"통합 스토리와 별도인 카공"}]' from app_private.intents_for(viewer,author,'new',search));
  assert (select marker->>'storyId' from app_private.intents_for(viewer,author,'new'))=replacement->>'id';
  perform set_config('request.jwt.claim.sub',viewer::text,true);
  assert public.friend_discovery('new','{"available":true}')->'people' @> jsonb_build_array(
    jsonb_build_object('id',author,'intent',jsonb_build_object('storyId',replacement->>'id')));
  perform public.app_command('block',jsonb_build_object('userId',author));
  assert (select marker is null from app_private.intents_for(viewer,author,'new'));
  perform public.app_command('unblock',jsonb_build_object('userId',author));
  blocked:=public.contact_privacy('add','{"phone":"+1 (202) 555-0102"}');
  assert (select marker is null from app_private.intents_for(viewer,author,'new'));
  perform public.contact_privacy('remove',jsonb_build_object('id',blocked#>>'{entries,0,id}'));
  perform set_config('request.jwt.claim.sub',author::text,true);
  perform public.app_command('social_preferences','{"mode":"E"}');
  assert (select marker is null from app_private.intents_for(viewer,author,'new'));
  perform public.app_command('social_preferences','{"mode":"I","acceptingInvites":true}');
  assert app_private.story_visible(viewer,author,'new')->>'id'=replacement->>'id';
  story:=public.social_story('set',jsonb_build_object('kind','BORED_NOW','scope','met','intensity',1,
    'expectedStoryId',replacement->>'id','expectedVersion',replacement->>'version'))->'story';
  assert story->>'id'=replacement->>'id' and story->>'expiresAt'=replacement->>'expiresAt' and story->>'intensity'='1';
  assert story->>'version'<>replacement->>'version';
  begin
    perform public.social_story('set',jsonb_build_object('kind','BORED_NOW','scope','all',
      'expectedStoryId',replacement->>'id','expectedVersion',replacement->>'version'));
    raise assert_failure using message='A stale editor overwrote a newer audience';
  exception when raise_exception then null;
  end;
  begin
    perform public.social_story('clear',jsonb_build_object('expectedStoryId',replacement->>'id','expectedVersion',replacement->>'version'));
    raise assert_failure using message='A stale editor deleted a newer story version';
  exception when raise_exception then null;
  end;
  assert app_private.story_visible(viewer,author,'new') is null;
  perform public.social_story('clear',jsonb_build_object('expectedStoryId',story->>'id','expectedVersion',story->>'version'));
  assert public.social_story('get') @> '{"story":null,"savedScope":"met"}';
  assert (select cards @> '[{"title":"통합 스토리와 별도인 카공"}]' from app_private.intents_for(viewer,author,'new',search));
  update app_private.runtime set test_now=t+interval '1 minute' where singleton;
  replacement:=public.social_story('set','{"kind":"BORED_NOW","scope":"new"}')->'story';
  update app_private.runtime set test_now=(replacement->>'expiresAt')::timestamptz where singleton;
  perform app_private.clean_social_stories();
  assert public.social_story('get') @> '{"story":null,"savedScope":"new"}';
  assert (select marker->>'storyId' is null from app_private.intents_for(viewer,author,'new'));
  assert exists (select 1 from app_private.social_stories where user_id=author and text is null);
end
$test$;
rollback;
