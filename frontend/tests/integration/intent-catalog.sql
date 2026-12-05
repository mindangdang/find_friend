-- Catalog changes are scoped to the disposable fixture transaction.
begin;
do $test$
declare
  viewer constant uuid:='10000000-0000-4000-8000-000000000001';
  pending_uid constant uuid:='10000000-0000-4000-8000-000000000009';
  operator constant uuid:='10000000-0000-4000-8000-000000000030';
  snapshot jsonb;
  activity constant jsonb:='{"id":"test-catalog","label":"테스트 활동","category":"other","tags":["community","make"],"active":true}';
  alias constant jsonb:='{"id":"test-catalog","label":"테스트 직접 입력 표현","listed":false,"active":true}';
  preset constant jsonb:='{"id":"test-catalog-preset","title":"테스트 창작 모임","activityIds":["test-catalog","cafe-study"],"frequency":"weekly","combination":"all","active":true}';
begin
  assert not has_table_privilege('authenticated','app_private.intent_activity_aliases','SELECT');
  assert not has_function_privilege('anon','public.intent_catalog(text,jsonb)','EXECUTE');
  assert not has_function_privilege('authenticated','app_private.intent_activity_id(text)','EXECUTE');
  assert app_private.intent_activity_id('카공')='cafe-study';
  assert app_private.intent_activity_id('  카페 에서 과제하기  ')='cafe-study';
  assert app_private.intent_activity_id('같이 저녁 먹기')='meal';
  assert app_private.intent_activity_id('근력 운동')='fitness';
  assert app_private.intent_activity_id('사진 산책')='photography';
  assert app_private.intent_activity_id('ＰＣ방')='pc';
  assert app_private.intent_activity_id('카페 투어')='cafe-tour';
  assert app_private.intent_activity_similarity('cafe-study','cafe-study')=1;
  assert app_private.intent_activity_similarity('cafe-study','cafe-tour') between .50 and .99;
  assert app_private.intent_activity_similarity('food-tour','brunch') between .01 and .49;
  assert app_private.intent_activity_similarity('running','movie')=0;

  perform set_config('request.jwt.claim.sub',pending_uid::text,true);
  begin
    perform public.intent_catalog('list');
    raise assert_failure using message='unverified account read the intent catalog';
  exception when insufficient_privilege then null;
  end;
  perform set_config('request.jwt.claim.sub',viewer::text,true);
  snapshot:=public.intent_catalog('list');
  assert jsonb_array_length(snapshot->'categories')=12;
  assert jsonb_array_length(snapshot->'activities') between 60 and 100;
  assert jsonb_typeof(snapshot->'personalizedActivityIds')='array';
  assert jsonb_typeof(snapshot->'wishlistActivityIds')='array';
  assert not (snapshot::text like '%aliasEntries%');
  assert snapshot->'presets' @> '[{"id":"shop-and-eat","activityIds":["clothes-shopping","meal"],"combination":"all"}]';
  begin
    perform public.intent_catalog('manage');
    raise assert_failure using message='regular user read the catalog management view';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.intent_catalog('save_preset',preset);
    raise assert_failure using message='regular user wrote a catalog preset';
  exception when insufficient_privilege then null;
  end;

  perform set_config('request.jwt.claim.sub',operator::text,true);
  perform public.intent_catalog('save_activity',activity);
  perform public.intent_catalog('save_alias',alias);
  perform public.intent_catalog('save_preset',preset);
  assert app_private.intent_activity_id('테스트직접입력표현')='test-catalog';
  assert public.intent_catalog('manage')->'activities' @>
    '[{"id":"test-catalog","active":true,"aliasEntries":[{"label":"테스트 직접 입력 표현","listed":false}]}]';
  begin
    perform public.intent_catalog('save_alias',alias||'{"id":"meal"}');
    raise assert_failure using message='duplicate alias accepted for another activity';
  exception when raise_exception then null;
  end;
  begin
    perform public.intent_catalog('save_preset',preset||'{"activityIds":["meal","meal"]}');
    raise assert_failure using message='duplicate activities accepted for a preset';
  exception when raise_exception then null;
  end;
  begin
    perform public.intent_catalog('save_preset',preset||'{"activityIds":["missing"]}');
    raise assert_failure using message='unknown activity accepted for a preset';
  exception when raise_exception then null;
  end;
  begin
    perform public.intent_catalog('save_alias',alias||'{"label":"카 공"}');
    raise assert_failure using message='canonical label accepted as an alias';
  exception when raise_exception then null;
  end;
  perform set_config('request.jwt.claim.sub',viewer::text,true);
  snapshot:=public.intent_catalog('list');
  assert snapshot->'presets' @> jsonb_build_array(preset-'active');
  assert snapshot->'activities' @> '[{"id":"test-catalog","aliases":[]}]';
  assert not (snapshot::text like '%테스트 직접 입력 표현%');

  perform set_config('request.jwt.claim.sub',operator::text,true);
  begin
    perform public.intent_catalog('save_preset',preset||'{"title":"잘못된 덮어쓰기","createOnly":true}');
    raise assert_failure using message='duplicate preset overwrote the current preset';
  exception when raise_exception then null;
  end;
  assert public.intent_catalog('list')->'presets' @> jsonb_build_array(preset-'active');
  perform public.intent_catalog('save_alias',alias||'{"previousLabel":"테스트 직접 입력 표현","listed":true}');
  assert public.intent_catalog('list')->'activities' @> '[{"id":"test-catalog","aliases":["테스트 직접 입력 표현"]}]';
  perform public.intent_catalog('save_alias',alias||'{"previousLabel":"테스트 직접 입력 표현","active":false}');
  assert app_private.intent_activity_id('테스트 직접 입력 표현') is null;
  perform public.intent_catalog('save_activity',activity||'{"active":false}');
  snapshot:=public.intent_catalog('list');
  assert not (snapshot->'activities' @> '[{"id":"test-catalog"}]');
  assert not (snapshot->'presets' @> '[{"id":"test-catalog-preset"}]');
  perform public.intent_catalog('save_activity',activity);
  assert public.intent_catalog('list')->'presets' @> '[{"id":"test-catalog-preset"}]';
  perform public.intent_catalog('save_preset',preset||'{"active":false}');
  assert not (public.intent_catalog('list')->'presets' @> '[{"id":"test-catalog-preset"}]');
  assert public.intent_catalog('manage')->'presets' @> '[{"id":"test-catalog-preset","active":false}]';
  assert exists(select 1 from app_private.content_audit a where a.actor=operator and a.action='intent_catalog:save_preset:test-catalog-preset');
end $test$;
rollback;
