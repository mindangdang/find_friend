-- Run against a disposable DB with local fixtures. The caller wraps this file in a transaction and rolls it back.
do $$
declare
  owner_id uuid:='10000000-0000-4000-8000-000000000002';
  met_id uuid:='10000000-0000-4000-8000-000000000001';
  new_id uuid:='10000000-0000-4000-8000-000000000003';
  t timestamptz:=app_private.clock();
  own jsonb; card jsonb; body jsonb; source_id uuid; uploaded bytea; fetched bytea; independent_id uuid;
  raw_jpeg bytea:=decode(
    '/9j/4AAQSkZJRgABAQAAAQABAAD/2wCEABALDA4MChAODQ4SERATGCgaGBYWGDEjJR0oOjM9PDkzODdASFxOQERXRTc4UG1RV19i' ||
    'Z2hnPk1xeXBkeFxlZ2MBERISGBUYLxoaL2NCOEJjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2Nj' ||
    'Y2NjY//AABEIAAEAAQMBEQACEQEDEQH/xAGiAAABBQEBAQEBAQAAAAAAAAAAAQIDBAUGBwgJCgsQAAIBAwMCBAMFBQQEAAABfQEC' ||
    'AwAEEQUSITFBBhNRYQcicRQygZGhCCNCscEVUtHwJDNicoIJChYXGBkaJSYnKCkqNDU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVm' ||
    'Z2hpanN0dXZ3eHl6g4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2drh4uPk5ebn6Onq' ||
    '8fLz9PX29/j5+gEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoLEQACAQIEBAMEBwUEBAABAncAAQIDEQQFITEGEkFRB2FxEyIy' ||
    'gQgUQpGhscEJIzNS8BVictEKFiQ04SXxFxgZGiYnKCkqNTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqCg4SF' ||
    'hoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2dri4+Tl5ufo6ery8/T19vf4+fr/2gAMAwEA' ||
    'AhEDEQA/AKteKfWH/9k=','base64');
begin
  delete from app_private.social_stories where user_id=owner_id;
  delete from app_private.rate_limits where user_id in (owner_id,met_id,new_id) and action like 'story_%';
  delete from public.user_blocks where blocker in (owner_id,met_id,new_id) and blocked in (owner_id,met_id,new_id);
  update app_private.runtime set test_now=t;
  update public.private_user_data set social_mode='I',accepting_invites=true where user_id in (owner_id,met_id,new_id);
  update public.private_user_data set social_mode='E' where user_id=met_id;
  perform app_private.mock_transit_routing(owner_id);
  insert into app_private.v7_preferences(user_id,discoverable) values(owner_id,true)
    on conflict(user_id) do update set discoverable=true;
  insert into app_private.user_intents(user_id,title,combination,timezone,schedule_condition,frequency,frequency_condition,
    intensity,scope,status,starts_at,expires_at,updated_at)
  values(owner_id,'별도 활동 의도','all','Asia/Seoul','unknown','undecided','unknown',2,'private','active',t,t+interval '7 days',t)
  returning id into independent_id;

  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  own:=public.social_story('set','{"text":"기존 일상 스토리","scope":"all"}');
  if own#>>'{story,kind}' is distinct from 'TEXT' then raise exception 'V6 publication failed'; end if;
  perform set_config('request.jwt.claim.sub',met_id::text,true);
  if public.social_story('view',jsonb_build_object('id',owner_id))->>'text' is distinct from '기존 일상 스토리' then
    raise exception 'V6 audience changed';
  end if;
  update public.private_user_data set social_mode='E' where user_id=owner_id;
  update public.private_user_data set social_mode='I' where user_id=met_id;
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  own:=public.social_story('get_v7');
  if own->'canPost' is distinct from 'true'::jsonb or own->'savedScope' is distinct from 'null'::jsonb then
    raise exception 'V6 consent was reused for V7';
  end if;

  uploaded:=substring(raw_jpeg for 2)||decode('ffe100066d657461','hex')||substring(raw_jpeg from 3)||decode('706976','hex');
  if app_private.story_jpeg(substring(raw_jpeg for octet_length(raw_jpeg)-2)||decode('ffff','hex')) is not null then
    raise exception 'Truncated photo unexpectedly passed';
  end if;
  body:=jsonb_build_object('scope','met','activity','coffee','photo',encode(uploaded,'base64'),
    'expectedStoryId',own#>>'{story,id}','expectedVersion',own->>'savedVersion');
  own:=public.social_story('set_v7',body);
  source_id:=(own#>>'{story,id}')::uuid;
  perform set_config('request.jwt.claim.sub',met_id::text,true);
  card:=public.social_story('view_v7',jsonb_build_object('id',owner_id));
  if card->>'id' is distinct from source_id::text or card->'acceptsProposals' is distinct from 'false'::jsonb then
    raise exception 'Role-independent publication or default proposal setting failed';
  end if;
  if not exists(select 1 from jsonb_array_elements(public.social_story('discover_v7')) item
    where item#>>'{story,id}'=source_id::text) then raise exception 'Story missing from discovery'; end if;
  fetched:=decode(public.social_story('photo_v7',jsonb_build_object('id',owner_id,'storyId',source_id,'version',card->>'version')) #>> '{}','base64');
  if fetched is distinct from app_private.story_jpeg(raw_jpeg) or fetched is null or position(decode('6d657461','hex') in fetched)>0
    or substring(fetched from octet_length(fetched)-1)<>decode('ffd9','hex') then
    raise exception 'Photo metadata filtering failed';
  end if;
  perform set_config('request.jwt.claim.sub',new_id::text,true);
  if public.social_story('view_v7',jsonb_build_object('id',owner_id)) is not null
    or public.social_story('photo_v7',jsonb_build_object('id',owner_id,'storyId',source_id,'version',card->>'version')) is not null then
    raise exception 'Photo or story escaped its audience';
  end if;
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  body:=jsonb_build_object('kind','ACTIVITY_INTENT','scope','all','activity','running','purpose','hobby',
    'availableAt',t+interval '1 hour','durationMinutes',45,'budgetMax',8000,'acceptsProposals',true,
    'expectedStoryId',source_id,'expectedVersion',own->>'savedVersion');
  own:=public.social_story('set_v7',body);
  begin
    perform public.social_story('set_v7',body||'{"budgetMax":5000}'::jsonb);
    raise exception 'Stale replace unexpectedly succeeded' using errcode='XX000';
  exception when raise_exception then null;
  end;
  source_id:=(own#>>'{story,id}')::uuid;
  card:=app_private.story_opportunity(new_id,owner_id,source_id,'running');
  if card->>'purpose' is distinct from 'hobby' or card->'durationMinutes' is distinct from '45'::jsonb
    or card->'budgetMax' is distinct from '8000'::jsonb or (card->>'availableAt')::timestamptz is distinct from t+interval '1 hour'
    or app_private.story_opportunity(new_id,owner_id,source_id,'coffee') is not null then
    raise exception 'Structured story did not produce only its consented opportunity';
  end if;
  insert into public.user_blocks(blocker,blocked) values(new_id,owner_id);
  if app_private.story_opportunity(new_id,owner_id,source_id,'running') is not null then
    raise exception 'Blocked proposal source escaped';
  end if;
  update app_private.v7_preferences set discoverable=false,other_activities=false where user_id=owner_id;
  if app_private.story_opportunity(met_id,owner_id,source_id,'running') is not null then
    raise exception 'Global discovery preference was ignored';
  end if;
  own:=public.social_story('clear_v7',jsonb_build_object('expectedStoryId',source_id,'expectedVersion',own->>'savedVersion'));
  if own->'story' is distinct from 'null'::jsonb or app_private.story_opportunity(met_id,owner_id,source_id,'running') is not null
    or exists(select 1 from app_private.social_stories where user_id=owner_id and
      (photo is not null or activity_id is not null or accepts_proposals)) then raise exception 'Clear left story data live'; end if;

  own:=public.social_story('set_v7',jsonb_build_object('kind','MEETING_INTENT','expectedVersion',own->>'savedVersion'));
  if own#>>'{story,text}' is distinct from '새로운 친구를 만나고 싶어요'
    or (own#>>'{story,expiresAt}')::timestamptz is distinct from t+interval '24 hours' then
    raise exception 'Quick meeting intent text or duration changed';
  end if;
  own:=public.social_story('set_v7',jsonb_build_object('kind','BORED_NOW','expectedStoryId',own#>>'{story,id}',
    'expectedVersion',own->>'savedVersion'));
  if (own#>>'{story,expiresAt}')::timestamptz is distinct from t+interval '2 hours' then
    raise exception 'BORED_NOW duration changed';
  end if;
  update app_private.runtime set test_now=t+interval '2 hours';
  if app_private.story_v7_visible(met_id,owner_id) is not null then raise exception 'Expired story remained visible'; end if;
  perform app_private.clean_social_stories();
  if not exists(select 1 from app_private.user_intents where id=independent_id and status='active') then
    raise exception 'Independent intent did not survive story lifecycle';
  end if;
end $$;
