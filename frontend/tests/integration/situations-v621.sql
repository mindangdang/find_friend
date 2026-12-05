begin;
do $test$
declare
  viewer constant uuid:='10000000-0000-4000-8000-000000000001';
  other_viewer constant uuid:='10000000-0000-4000-8000-000000000002';
  pending_uid constant uuid:='10000000-0000-4000-8000-000000000009';
  operator_uid constant uuid:='10000000-0000-4000-8000-000000000030';
  metadata constant jsonb:='{"description":"동네에서 같이 걸어요.","icon":"map-pin","purpose":"companion","availability":[],
    "days":[],"hours":[],"months":[],"tags":["outdoors"],"representative":true,"priority":100,
    "modes":["I"],"enabled":true,"requires":"offline"}';
  replacement jsonb:='{"id":"a-test-situation","title":"함께 걷기","activityIds":["walk"],"active":true}';
  first_home jsonb;
  second_home jsonb;
begin
  assert not has_table_privilege('authenticated','app_private.activity_shortcuts','SELECT');
  assert not has_function_privilege('anon','public.situation_home(text,jsonb)','EXECUTE');
  assert not has_function_privilege('authenticated','app_private.situation_home_snapshot(uuid,text,text)','EXECUTE');

  perform set_config('request.jwt.claim.sub',pending_uid::text,true);
  begin
    perform public.situation_home('list');
    raise assert_failure using message='unverified account could read the situation home';
  exception when insufficient_privilege then null;
  end;

  update public.private_user_data set social_mode='I' where user_id in (viewer,other_viewer);
  delete from public.user_interests where user_id in (viewer,other_viewer);
  delete from app_private.lifestyle_fields where user_id in (viewer,other_viewer);
  delete from app_private.activity_saves where user_id in (viewer,other_viewer);
  update app_private.runtime set test_now='2026-12-07T00:00:00Z' where singleton;
  perform set_config('request.jwt.claim.sub',viewer::text,true);
  first_home:=public.situation_home('list','{"timezone":"Asia/Seoul"}');
  second_home:=public.situation_home('list','{"timezone":"America/Los_Angeles"}');
  assert first_home#>>'{representative,0,id}'='situation-dinner';
  assert first_home#>>'{representative,1,id}'='situation-weekend-study';
  assert first_home#>>'{representative,0,search,timezone}'='Asia/Seoul';
  assert second_home#>>'{representative,0,search,timezone}'='America/Los_Angeles';
  assert first_home->'suggested' @> '[{"id":"situation-morning-run"}]';
  assert second_home->'suggested' @> '[{"id":"situation-weekend-art"}]';
  assert jsonb_array_length(first_home->'recent')=0 and jsonb_array_length(first_home->'favorites')=0;
  assert first_home::text not like '%"candidateCount"%';
  assert not public.intent_catalog('list')->'presets' @> '[{"id":"situation-dinner"}]';

  insert into public.user_interests(user_id,interest_id) values(viewer,'run');
  insert into app_private.activity_saves(user_id,activity_id,public_interest)
    values(viewer,'40000000-0000-4000-8000-000000000002',false);
  first_home:=public.situation_home('list','{"timezone":"Asia/Seoul"}');
  assert first_home->'suggested' @> '[{"id":"situation-morning-run","reason":"interest"}]';
  update app_private.runtime set test_now='2026-12-07T08:00:00Z' where singleton;
  first_home:=public.situation_home('list','{"timezone":"Asia/Seoul"}');
  assert first_home->'suggested' @> '[{"id":"situation-walk","reason":"wishlist"}]';
  assert first_home#>>'{representative,0,id}'='situation-dinner';
  perform set_config('request.jwt.claim.sub',other_viewer::text,true);
  assert not public.situation_home('list')->'suggested' @> '[{"reason":"wishlist"}]';
  perform set_config('request.jwt.claim.sub',viewer::text,true);

  perform public.situation_home('record','{"id":"situation-dinner","kind":"preset","source":"impression"}');
  perform public.situation_home('record','{"id":"situation-dinner","kind":"preset","source":"representative"}');
  perform public.situation_home('record','{"id":"situation-dinner","kind":"preset","source":"recent"}');
  perform public.situation_home('favorite','{"id":"situation-dinner","kind":"preset","favorite":true}');
  perform public.situation_home('record','{"id":"meal","kind":"activity","source":"search"}');
  perform public.situation_home('record','{"source":"search"}');
  assert public.situation_home('list')->'frequent' @> '[{"id":"situation-dinner"}]';
  assert public.situation_home('list')->'recent' @> '[{"id":"situation-dinner"},{"id":"meal"}]';
  assert public.situation_home('list')->'favorites' @> '[{"id":"situation-dinner"}]';
  assert exists(select 1 from public.audit_logs where actor=viewer and event='situation_card_impression' and entity is null);
  assert exists(select 1 from public.audit_logs where actor=viewer and event='activity_search' and entity is null);
  begin
    perform public.situation_home('record','{"source":"search","text":"should never be accepted"}');
    raise assert_failure using message='tracking accepted free text';
  exception when raise_exception then null;
  end;
  begin
    perform public.situation_home('clear_recent',jsonb_build_object('uid',other_viewer));
    raise assert_failure using message='shortcut cleanup accepted a different account ID';
  exception when raise_exception then null;
  end;
  begin
    perform public.situation_home('save_preset',replacement||jsonb_build_object('situation',metadata));
    raise assert_failure using message='non-operator changed situation metadata';
  exception when insufficient_privilege then null;
  end;

  perform set_config('request.jwt.claim.sub',other_viewer::text,true);
  assert public.situation_home('list')->'recent'='[]' and public.situation_home('list')->'favorites'='[]';
  perform set_config('request.jwt.claim.sub',viewer::text,true);
  perform public.situation_home('clear_recent');
  first_home:=public.situation_home('list');
  assert first_home->'recent'='[]' and first_home->'frequent'='[]';
  assert first_home->'favorites' @> '[{"id":"situation-dinner"}]';
  perform public.situation_home('favorite','{"id":"situation-dinner","kind":"preset","favorite":false}');
  assert public.situation_home('list')->'favorites'='[]';

  perform set_config('request.jwt.claim.sub',operator_uid::text,true);
  begin
    perform public.situation_home('save_preset',replacement||jsonb_build_object('situation',metadata||'{"hours":[24]}'));
    raise assert_failure using message='operator wrote invalid metadata';
  exception when raise_exception then null;
  end;
  assert not exists(select 1 from app_private.intent_presets where id='a-test-situation');
  perform public.situation_home('save_preset',replacement||jsonb_build_object('situation',metadata));
  assert public.intent_catalog('manage')->'presets' @> '[{"id":"a-test-situation","situation":{"enabled":true}}]';
  perform set_config('request.jwt.claim.sub',viewer::text,true);
  assert public.situation_home('list')->'representative' @> '[{"id":"a-test-situation"}]';
  update public.private_user_data set social_mode='E' where user_id=viewer;
  assert not public.situation_home('list')->'representative' @> '[{"id":"a-test-situation"}]';
  update public.private_user_data set social_mode='I' where user_id=viewer;
  perform set_config('request.jwt.claim.sub',operator_uid::text,true);
  perform public.situation_home('save_preset',replacement||jsonb_build_object('situation',metadata||'{"endsAt":"2026-12-06T00:00:00Z"}'));
  perform set_config('request.jwt.claim.sub',viewer::text,true);
  assert not public.situation_home('list')->'representative' @> '[{"id":"a-test-situation"}]';
  perform set_config('request.jwt.claim.sub',operator_uid::text,true);
  perform public.situation_home('save_preset',replacement||jsonb_build_object('situation',metadata||'{"requires":"voice"}'));
  perform set_config('request.jwt.claim.sub',viewer::text,true);
  assert not public.situation_home('list')->'representative' @> '[{"id":"a-test-situation"}]';
  assert not public.intent_catalog('list')->'presets' @> '[{"id":"a-test-situation"}]';
end
$test$;
rollback;
