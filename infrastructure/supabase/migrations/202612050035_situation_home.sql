-- A situation is display and prefill metadata for an existing V6.2 preset.
alter table app_private.intent_presets add column situation jsonb;

create table app_private.activity_shortcuts (
  user_id uuid not null references auth.users on delete cascade,
  target_type text not null check(target_type in ('preset','activity')),
  target_id text not null check(target_id ~ '^[a-z][a-z0-9-]{1,39}$'),
  last_used_at timestamptz,
  uses integer not null default 0 check(uses between 0 and 1000),
  favorite_at timestamptz,
  primary key(user_id,target_type,target_id),
  check ((last_used_at is null and uses=0) or (last_used_at is not null and uses>0))
);
alter table app_private.activity_shortcuts enable row level security;
revoke all on app_private.activity_shortcuts from public,anon,authenticated;

create function app_private.valid_situation(meta jsonb) returns boolean
language plpgsql stable set search_path='' as $$
declare field text; upper_bound integer; lower_bound integer; values_list jsonb;
begin
  if jsonb_typeof(meta) is distinct from 'object' or length(meta::text)>2200
    or meta-array['description','icon','purpose','availability','days','hours','months','startsAt','endsAt',
      'tags','representative','priority','enabled','modes','requires']<>'{}'
    or jsonb_typeof(meta->'description') is distinct from 'string' or length(trim(meta->>'description')) not between 1 and 120
    or (meta->>'description') ~ '[[:cntrl:]]'
    or jsonb_typeof(meta->'icon') is distinct from 'string'
    or meta->>'icon' not in ('coffee','sun','moon','activity','book-open','image','shopping-bag','map-pin','users','gift','grid')
    or jsonb_typeof(meta->'purpose') is distinct from 'string'
    or meta->>'purpose' not in ('friend','hobby','companion','conversation','study','regular')
    or jsonb_typeof(meta->'enabled') is distinct from 'boolean'
    or jsonb_typeof(meta->'representative') is distinct from 'boolean'
    or jsonb_typeof(meta->'priority') is distinct from 'number'
    or (meta->>'priority') !~ '^-?[0-9]{1,3}$'
    or (meta->>'priority')::integer not between -100 and 100
    or jsonb_typeof(meta->'modes') is distinct from 'array'
    or meta->'modes' not in ('["E"]','["I"]','["E","I"]','["I","E"]')
    or jsonb_typeof(meta->'tags') is distinct from 'array'
    or jsonb_typeof(meta->'requires') is distinct from 'string'
    or meta->>'requires' not in ('offline','activities','voice','online','dating')
    or jsonb_typeof(meta->'availability') is distinct from 'array'
    or not app_private.valid_intent_availability(meta->'availability','Asia/Seoul') then
    return false;
  end if;
  if jsonb_array_length(meta->'tags')>8 or exists(select 1 from jsonb_array_elements(meta->'tags') v
    where jsonb_typeof(v) is distinct from 'string' or v #>> '{}' !~ '^[A-Za-z0-9-]{1,30}$')
    or exists(select 1 from jsonb_array_elements(meta->'availability') v where not (v ? 'weekday')
      or jsonb_typeof(v->'weekday') is distinct from 'number') then return false; end if;
  foreach field in array array['days','hours','months'] loop
    if jsonb_typeof(meta->field) is distinct from 'array' then return false; end if;
    values_list:=meta->field;
    upper_bound:=case field when 'days' then 7 when 'months' then 12 else 23 end;
    lower_bound:=case when field='hours' then 0 else 1 end;
    if jsonb_array_length(values_list)>24 or exists(select 1 from jsonb_array_elements(values_list) v
      where case when jsonb_typeof(v)='number' and v::text ~ '^[0-9]{1,2}$'
        then v::text::integer not between lower_bound and upper_bound else true end) then return false; end if;
  end loop;
  foreach field in array array['startsAt','endsAt'] loop
    if meta ? field and (jsonb_typeof(meta->field) is distinct from 'string'
      or (meta->>field) !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(Z|[+-][0-9]{2}:[0-9]{2})$') then
      return false;
    end if;
    perform (meta->>field)::timestamptz;
  end loop;
  return not (meta ?& array['startsAt','endsAt']) or (meta->>'startsAt')::timestamptz<(meta->>'endsAt')::timestamptz;
exception when data_exception then return false;
end $$;

alter table app_private.intent_presets add constraint intent_preset_situation_valid
  check(situation is null or app_private.valid_situation(situation));

with seed(id,title,activity_ids,frequency,description,icon,purpose,days,hours,months,tags,representative,priority,required_feature,availability) as (
  values
  ('situation-dinner','오늘 저녁 같이 밥 먹을 사람','{meal}'::text[],'once','동네에서 저녁 한 끼 함께해요.','coffee','companion','[]'::jsonb,'[17,18,19,20,21]'::jsonb,'[]'::jsonb,'["meal"]'::jsonb,true,100,'offline','[]'::jsonb),
  ('situation-weekend-study','주말에 카공할 친구','{cafe-study}',null,'카페에서 각자 할 일을 하며 시간을 보내요.','book-open','study','[6,7]','[9,10,11,12,13,14,15,16,17]','[]','["study","indoors"]',true,90,'offline','[{"weekday":6,"startTime":"10:00","endTime":"17:00"},{"weekday":7,"startTime":"10:00","endTime":"17:00"}]'),
  ('situation-after-work','퇴근 후 함께 운동할 친구','{fitness}',null,'평일 저녁에 운동을 함께해요.','activity','hobby','[1,2,3,4,5]','[17,18,19,20,21]','[]','["training","indoors"]',false,37,'offline','[]'),
  ('situation-morning-run','아침에 같이 달릴 친구','{running}',null,'하루를 가벼운 러닝으로 시작해요.','sun','hobby','[]','[5,6,7,8,9]','[]','["training","outdoors"]',false,36,'offline','[]'),
  ('situation-weekend-art','이번 주말 전시 보러 갈 친구','{exhibition}',null,'보고 싶던 전시를 함께 둘러봐요.','image','hobby','[6,7]','[9,10,11,12,13,14,15,16,17,18]','[]','["art","indoors"]',false,35,'offline','[]'),
  ('situation-shopping','같이 쇼핑하러 갈 사람','{clothes-shopping}',null,'옷 구경하고 동네 상점도 둘러봐요.','shopping-bag','companion','[6,7]','[13,14,15,16,17,18,19]','[]','["shopping"]',false,31,'offline','[]'),
  ('situation-walk','심심한데 산책할 사람','{walk}',null,'가까운 곳에서 가볍게 걸어요.','map-pin','companion','[]','[15,16,17,18,19,20]','[]','["outdoors"]',false,27,'offline','[]'),
  ('situation-tomorrow','내일 함께할 활동 찾기','{meet}',null,'가까운 동네에서 만날 계획을 세워요.','moon','friend','[]','[22,23,0,1,2,3,4]','[]','["social"]',false,39,'offline','[]'),
  ('situation-christmas','크리스마스에 같이 놀 친구','{walk,cafe-tour}',null,'연말에 함께 산책하거나 카페에 가요.','gift','friend','[]','[]','[12]','["social"]',false,42,'offline','[]'),
  ('situation-winter','추운 날 같이 보드게임 할 친구','{board-games}',null,'따뜻한 실내에서 보드게임을 즐겨요.','grid','hobby','[6,7]','[]','[12,1,2]','["indoors"]',false,35,'offline','[]'),
  ('situation-swim','더운 날 같이 수영할 친구','{swimming}',null,'함께 수영하러 가요.','activity','hobby','[]','[10,11,12,13,14,15,16,17]','[6,7,8]','["water"]',false,42,'offline','[]'),
  ('situation-study-exam','시험 전에 같이 공부할 친구','{exam-prep}',null,'같은 공간에서 각자의 시험을 준비해요.','book-open','study','[]','[9,10,11,12,13,14,15,16,17]','[4,6,10,12]','["study"]',false,33,'offline','[]'),
  ('situation-autumn','가을에 같이 단풍 볼 친구','{walk,photography}',null,'산책하며 가을 풍경을 즐겨요.','image','hobby','[6,7]','[]','[9,10,11]','["outdoors"]',false,42,'offline','[]'),
  ('situation-regular-run','매주 러닝할 운동 메이트','{running}','weekly','일정을 맞춰 꾸준히 함께 달려요.','activity','regular','[]','[]','[]','["training","outdoors"]',false,29,'offline','[]'),
  ('situation-coffee','오늘 카페에서 이야기할 친구','{coffee}',null,'커피를 마시며 편하게 이야기해요.','coffee','conversation','[]','[10,11,12,13,14,15,16,17,18,19,20]','[]','["chat","indoors"]',false,28,'offline','[]')
)
insert into app_private.intent_presets(id,title,activity_ids,frequency,combination,situation)
select id,title,activity_ids,frequency,case when cardinality(activity_ids)>1 then 'any' else 'all' end,
  jsonb_build_object('description',description,'icon',icon,'purpose',purpose,'availability',availability,
    'days',days,'hours',hours,'months',months,'tags',tags,'representative',representative,
    'priority',priority,'requires',required_feature,'modes','["E","I"]'::jsonb,'enabled',true)
from seed;

-- Situation presets appear on the home, where eligibility is checked in the viewer's time zone.
-- Existing generic presets and the operational catalog preserve their contracts.
alter function app_private.intent_catalog_snapshot(uuid,boolean) rename to intent_catalog_snapshot_pre_situations;
create function app_private.intent_catalog_snapshot(uid uuid,manage boolean) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_set(catalog,'{presets}',coalesce((
    select jsonb_agg(value || case when manage and p.situation is not null then jsonb_build_object('situation',p.situation)
      else '{}'::jsonb end order by p.id)
    from jsonb_array_elements(catalog->'presets') entries(value)
    join app_private.intent_presets p on p.id=value->>'id'
    where manage or p.situation is null
  ),'[]'))
  from (select app_private.intent_catalog_snapshot_pre_situations(uid,manage) catalog) snapshot
$$;

create function app_private.situation_available(p app_private.intent_presets,mode text,zone text) returns boolean
language sql stable set search_path='' as $$
  select p.active and not exists(select 1 from unnest(p.activity_ids) ids(id)
    where not exists(select 1 from app_private.intent_activities a where a.id=ids.id and a.active))
    and (p.event_id is null or (app_private.experience_enabled('activities') and exists(
      select 1 from app_private.activities e where e.id=p.event_id and app_private.activity_visible(e))))
    and (p.situation is null or (
      p.situation->'enabled'='true' and p.situation->'modes' ? mode
      and (p.situation->>'requires'='offline' or (p.situation->>'requires'='activities' and app_private.experience_enabled('activities')))
      and coalesce((p.situation->>'startsAt')::timestamptz<=app_private.clock(),true)
      and coalesce((p.situation->>'endsAt')::timestamptz>app_private.clock(),true)
      and (p.situation->'months'='[]' or p.situation->'months' @> to_jsonb(extract(month from app_private.clock() at time zone zone)::integer))))
$$;

create function app_private.situation_search(ids text[],p app_private.intent_presets,zone text) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_strip_nulls(jsonb_build_object('activities',(select jsonb_agg(jsonb_build_object('id',id)) from unnest(ids) ids(id)),
    'combination',coalesce(p.combination,'all'),'purpose',p.situation->>'purpose','method','offline','timezone',zone,
    'availability',coalesce(p.situation->'availability','[]'),'scheduleCondition',
    case when p.situation->'availability'<>'[]' then 'preferred' else 'unknown' end,
    'frequency',coalesce(p.frequency,'undecided'),'frequencyCondition',
    case when p.frequency in ('once','occasionally','weekly','several_weekly') then 'preferred' else 'unknown' end,
    'allowSimilar',false,'openToCategory',false))
$$;

create function app_private.situation_home_snapshot(uid uuid,mode text,zone text) returns jsonb
language sql stable set search_path='' as $$
  with context as materialized (
    select (app_private.clock() at time zone zone) as local_now,
      (select f.value from app_private.lifestyle_fields f where f.user_id=uid and f.field='setting') as setting,
      (select f.value from app_private.lifestyle_fields f where f.user_id=uid and f.field='schedule') as schedule,
      array(select distinct a.id from public.user_interests ui join public.interests i on i.id=ui.interest_id
        join app_private.intent_activities a on a.id=app_private.intent_activity_id(i.label)
        where ui.user_id=uid) as interests,
      array(select distinct a.id from app_private.activity_saves s join app_private.activities e on e.id=s.activity_id
        join app_private.intent_activities a on a.id=app_private.intent_activity_id(e.title) or a.id=case e.category
          when 'outdoor' then 'walk' when 'culture' then 'exhibition' when 'food' then 'food-tour' when 'photo' then 'photography'
          when 'market' then 'market' when 'indoor' then 'board-games' end
        where s.user_id=uid and a.active and app_private.activity_visible(e) and app_private.experience_enabled('activities')) as wishlist,
      coalesce((select array_agg(distinct a.id) from app_private.user_intents i
        join app_private.user_intent_activities t on t.intent_id=i.id
        join app_private.intent_activities a on a.id=coalesce(t.activity_id,app_private.intent_activity_id(t.custom_label)) and a.active
        where i.user_id=uid and i.status in ('active','draft','paused')
          and i.frequency in ('weekly','several_weekly')), '{}'::text[]) as recurring
  ), nearby_candidates as materialized (
    select n.user_id
    from public.user_locations origin cross join public.app_config c
    join public.user_locations n on extensions.st_dwithin(origin.point,n.point,c.prefilter_m)
    where mode='E' and origin.user_id=uid and uid<>n.user_id
    order by n.point operator(extensions.<->) origin.point,n.user_id
    limit 80
  ), public_demand as materialized (
    select t.activity_id as id
    from nearby_candidates n join app_private.user_intents i on i.user_id=n.user_id
    join app_private.user_intent_activities t on t.intent_id=i.id and t.activity_id is not null
    where app_private.intent_visible(uid,i,'new')
    group by t.activity_id having count(distinct i.user_id)>=5
  ), shortcuts as materialized (select * from app_private.activity_shortcuts s where s.user_id=uid),
  presets as materialized (
    select p.id,'preset' as kind,p.activity_ids,
      coalesce((p.situation->>'representative')::boolean,false) as representative,
      coalesce((p.situation->>'priority')::integer,0) as priority,
      p.situation is not null as has_situation,
      p.activity_ids && c.interests as interest,p.activity_ids && c.wishlist as wishlist,
      p.activity_ids && c.recurring as recurring,
      exists(select 1 from public_demand d where d.id=any(p.activity_ids)) as aggregate_demand,
      coalesce((p.situation->'tags' ? c.setting)
        or (c.schedule like 'weekend%' and p.situation->'days'='[6,7]')
        or (c.schedule like '%Evening' and p.situation->'hours' @> '[18]'),false) as lifestyle,
      coalesce(p.situation->'days'<>'[]' and p.situation->'days' @> to_jsonb(extract(isodow from c.local_now)::integer),false) as day_match,
      coalesce(p.situation->'hours'<>'[]' and p.situation->'hours' @> to_jsonb(extract(hour from c.local_now)::integer),false) as hour_match,
      coalesce(p.situation->'months'<>'[]',false) as seasonal,
      coalesce(s.uses,0) as uses,s.last_used_at,s.favorite_at,
      exists(select 1 from shortcuts recent where recent.target_type='activity' and recent.target_id=any(p.activity_ids)
        and recent.last_used_at is not null) as recent_activity,
      jsonb_strip_nulls(jsonb_build_object('id',p.id,'kind','preset','title',p.title,'description',p.situation->>'description',
        'icon',coalesce(p.situation->>'icon','users'),'search',app_private.situation_search(p.activity_ids,p,zone),
        'eventId',p.event_id,'favorite',s.favorite_at is not null,
        'activityLabel',(select string_agg(a.label,' · ' order by ids.ordinality) from unnest(p.activity_ids) with ordinality ids(id,ordinality)
          join app_private.intent_activities a on a.id=ids.id))) as card
    from app_private.intent_presets p cross join context c
    left join shortcuts s on s.target_type='preset' and s.target_id=p.id
    where (p.situation is not null or s.target_id is not null) and app_private.situation_available(p,mode,zone)
  ), ranked as (
    select card || jsonb_build_object('reason',case
      when wishlist then 'wishlist' when interest then 'interest' when uses>0 or recent_activity then 'recent'
      when recurring then 'recurring' when lifestyle then 'lifestyle' when seasonal then 'season'
      when hour_match then 'time' when day_match then 'day' else 'discover' end) as card,
      priority+case when hour_match then 80 else 0 end+case when day_match then 44 else 0 end
        +case when seasonal then 30 else 0 end+case when interest then 55 else 0 end+case when wishlist then 65 else 0 end
        +case when recurring then 25 else 0 end+case when lifestyle then 20 else 0 end
        +case when aggregate_demand then 9 else 0 end
        +case when recent_activity then 16 else 0 end+least(uses*5,25) as score,id
    from presets where has_situation and not representative
  ), activity_cards as (
    select a.id,'activity' as kind,s.uses,s.last_used_at,s.favorite_at,
      jsonb_build_object('id',a.id,'kind','activity','title',a.label,'activityLabel',a.label,'icon','users',
        'favorite',s.favorite_at is not null,'search',app_private.situation_search(array[a.id],null,zone)) as card
    from app_private.intent_activities a join shortcuts s on s.target_type='activity' and s.target_id=a.id where a.active
  ), all_shortcuts as (
    select id,kind,uses,last_used_at,favorite_at,card from presets
    union all select id,kind,uses,last_used_at,favorite_at,card from activity_cards
  )
  select jsonb_build_object(
    'representative',coalesce((select jsonb_agg(card order by priority desc,id)
      from (select card,priority,id from presets where representative order by priority desc,id limit 2) top),'[]'),
    'suggested',coalesce((select jsonb_agg(card order by score desc,id)
      from (select card,score,id from ranked order by score desc,id limit 3) top),'[]'),
    'recent',coalesce((select jsonb_agg(card order by last_used_at desc,id,kind)
      from (select card,last_used_at,id,kind from all_shortcuts where last_used_at is not null
        order by last_used_at desc,id,kind limit 6) top),'[]'),
    'frequent',coalesce((select jsonb_agg(card order by uses desc,last_used_at desc,id,kind)
      from (select card,uses,last_used_at,id,kind from all_shortcuts where uses>1
        order by uses desc,last_used_at desc,id,kind limit 3) top),'[]'),
    'favorites',coalesce((select jsonb_agg(card order by favorite_at desc,id,kind)
      from (select card,favorite_at,id,kind from all_shortcuts where favorite_at is not null
        order by favorite_at desc,id,kind limit 12) top),'[]'))
$$;

create function public.situation_home(action text,body jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  uid uuid:=auth.uid();
  mode text;
  zone text:=coalesce(body->>'timezone','Asia/Seoul');
  selected_id text:=body->>'id';
  target_kind text:=body->>'kind';
  source text:=body->>'source';
  favorite boolean;
  now_at timestamptz:=app_private.clock();
begin
  if not app_private.active(uid) then
    raise exception using errcode='42501',message='가입 및 인증을 완료해 주세요.';
  end if;
  if jsonb_typeof(body) is distinct from 'object' or length(body::text)>7100 then raise exception '활동 요청을 확인해 주세요.'; end if;
  if action='save_preset' then
    if not app_private.can_operate_content(uid) then
      raise exception using errcode='42501',message='콘텐츠 운영 권한이 필요해요.';
    end if;
    if body-array['id','title','activityIds','frequency','combination','eventId','active','createOnly','situation']<>'{}'
      or (body ? 'situation' and not app_private.valid_situation(body->'situation')) then
      raise exception '상황 추천의 시간, 공개 조건과 내용을 확인해 주세요.';
    end if;
    perform public.intent_catalog('save_preset',body-'situation');
    update app_private.intent_presets set situation=body->'situation' where id=selected_id;
    return jsonb_build_object('ok',true);
  end if;
  if action='list' then
    if body-'timezone'<>'{}' or (body ? 'timezone' and jsonb_typeof(body->'timezone') is distinct from 'string') or length(zone)>64
      or not exists(select 1 from pg_catalog.pg_timezone_names where name=zone) then raise exception '시간대를 확인해 주세요.'; end if;
    perform app_private.limit_action(uid,'situation_home_read',90);
    select d.social_mode into mode from public.private_user_data d where d.user_id=uid;
    return app_private.situation_home_snapshot(uid,mode,zone);
  end if;
  if action='clear_recent' then
    if body<>'{}' then raise exception '활동 요청을 확인해 주세요.'; end if;
    perform app_private.limit_action(uid,'situation_home_write',120);
    perform pg_advisory_xact_lock(21437,hashtext(uid::text));
    delete from app_private.activity_shortcuts where user_id=uid and favorite_at is null;
    update app_private.activity_shortcuts set last_used_at=null,uses=0 where user_id=uid and last_used_at is not null;
    return jsonb_build_object('ok',true);
  end if;
  if action not in ('record','favorite') or action is null then raise exception '지원하지 않는 활동 요청이에요.'; end if;
  if body-array['id','kind','source','favorite','timezone']<>'{}'
    or (body ? 'timezone' and jsonb_typeof(body->'timezone') is distinct from 'string') or length(zone)>64
    or not exists(select 1 from pg_catalog.pg_timezone_names where name=zone) then raise exception '활동 요청을 확인해 주세요.'; end if;
  if action='record' and (body ? 'favorite' or jsonb_typeof(body->'source') is distinct from 'string'
    or source not in ('impression','representative','recommended','favorite','frequent','recent','search','picker','friend_search')) then
    raise exception '활동 경로를 확인해 주세요.';
  elsif action='favorite' and (body ? 'source' or jsonb_typeof(body->'favorite') is distinct from 'boolean') then
    raise exception '즐겨찾기 설정을 확인해 주세요.';
  end if;
  perform app_private.limit_action(uid,'situation_home_write',120);
  if action='record' and source in ('search','friend_search') and not (body ?| array['kind','id']) then
    perform app_private.event(uid,'activity_'||source);
    return jsonb_build_object('ok',true);
  end if;
  if jsonb_typeof(body->'kind') is distinct from 'string' or target_kind not in ('preset','activity')
    or jsonb_typeof(body->'id') is distinct from 'string' or selected_id !~ '^[a-z][a-z0-9-]{1,39}$' then
    raise exception '선택한 활동을 확인해 주세요.';
  end if;
  select d.social_mode into mode from public.private_user_data d where d.user_id=uid;
  if target_kind='preset' and not exists(select 1 from app_private.intent_presets p
    where p.id=selected_id and app_private.situation_available(p,mode,zone))
    or target_kind='activity' and not exists(select 1 from app_private.intent_activities a where a.id=selected_id and a.active) then
    raise exception '현재 사용할 수 없는 활동이에요.';
  end if;
  if action='record' and source in ('impression','representative','recommended') and not exists(
    select 1 from app_private.intent_presets p where target_kind='preset' and p.id=selected_id and p.situation is not null
      and (source<>'representative' or p.situation->'representative'='true')
      and (source<>'recommended' or p.situation->'representative'='false')) then
    raise exception '상황 카드를 확인해 주세요.';
  end if;
  if action='record' and source in ('impression','friend_search') then
    perform app_private.event(uid,case when source='impression' then 'situation_card_impression' else 'activity_friend_search' end);
    return jsonb_build_object('ok',true);
  end if;
  perform pg_advisory_xact_lock(21437,hashtext(uid::text));
  if action='record' then
    insert into app_private.activity_shortcuts as s(user_id,target_type,target_id,last_used_at,uses)
      values(uid,target_kind,selected_id,now_at,1)
      on conflict on constraint activity_shortcuts_pkey do update set last_used_at=greatest(s.last_used_at,now_at),uses=least(s.uses+1,1000);
    delete from app_private.activity_shortcuts s where s.user_id=uid and s.favorite_at is null
      and (s.target_type,s.target_id) in (select x.target_type,x.target_id from app_private.activity_shortcuts x
        where x.user_id=uid and x.favorite_at is null order by x.last_used_at desc,x.target_id,x.target_type offset 40);
    perform app_private.event(uid,case when source in ('representative','recommended') then 'situation_card_'||source
      else 'activity_'||source end);
  else
    favorite:=(body->>'favorite')::boolean;
    if favorite then
      if (select count(*) from app_private.activity_shortcuts s where s.user_id=uid and s.favorite_at is not null)>=12
        and not exists(select 1 from app_private.activity_shortcuts s where s.user_id=uid and s.target_type=target_kind
          and s.target_id=selected_id and s.favorite_at is not null) then raise exception '즐겨찾기는 12개까지 저장할 수 있어요.'; end if;
      insert into app_private.activity_shortcuts as s(user_id,target_type,target_id,favorite_at)
        values(uid,target_kind,selected_id,now_at)
        on conflict on constraint activity_shortcuts_pkey do update set favorite_at=coalesce(s.favorite_at,now_at);
    else
      delete from app_private.activity_shortcuts s where s.user_id=uid and s.target_type=target_kind and s.target_id=selected_id
        and s.last_used_at is null;
      update app_private.activity_shortcuts s set favorite_at=null where s.user_id=uid and s.target_type=target_kind and s.target_id=selected_id;
    end if;
  end if;
  return jsonb_build_object('ok',true);
end $$;

revoke execute on function app_private.valid_situation(jsonb),app_private.intent_catalog_snapshot(uuid,boolean),
  app_private.situation_available(app_private.intent_presets,text,text),app_private.situation_search(text[],app_private.intent_presets,text),
  app_private.situation_home_snapshot(uuid,text,text) from public,anon,authenticated,service_role;
revoke execute on function public.situation_home(text,jsonb) from public,anon,service_role;
grant execute on function public.situation_home(text,jsonb) to authenticated;

create function app_private.track_activity_intent_registration() returns trigger
language plpgsql set search_path='' as $$
begin
  if auth.uid()=new.user_id and not new.legacy and new.status in ('draft','active')
    and (tg_op='INSERT' or (old.status='draft' and new.status='active')) then
    perform app_private.event(new.user_id,case when new.status='active' then 'activity_intent_published' else 'activity_intent_draft_saved' end);
  end if;
  return new;
end $$;
create trigger track_activity_intent_registration after insert or update of status on app_private.user_intents
  for each row execute function app_private.track_activity_intent_registration();
revoke execute on function app_private.track_activity_intent_registration() from public,anon,authenticated,service_role;
