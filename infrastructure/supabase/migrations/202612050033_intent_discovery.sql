create function app_private.intent_keys(terms jsonb) returns text[]
language sql stable set search_path='' as $$
  select coalesce(array_agg(distinct coalesce(v->>'id',app_private.intent_activity_id(v->>'label'),
    'custom:'||app_private.intent_normalize(v->>'label'))),'{}') from jsonb_array_elements(terms) v
$$;

create function app_private.intent_search_input(input jsonb) returns jsonb
language plpgsql stable set search_path='' as $$
declare zone text:=coalesce(input->>'timezone','Asia/Seoul'); slots jsonb:=coalesce(input->'availability','[]');
  schedule text:=coalesce(input->>'scheduleCondition','unknown');
  frequency text:=coalesce(input->>'frequency','undecided');
  frequency_level text:=coalesce(input->>'frequencyCondition','unknown');
  method_value text:=coalesce(input->>'method','offline'); purpose_value text:=input->>'purpose';
  duration_value int:=(input->>'durationMinutes')::int;
  size_value int:=(input->>'headcount')::int;
  region_value text:=nullif(btrim(input->>'region'),'');
  budget_value int:=(input->>'budgetMax')::int;
begin
  if jsonb_typeof(input) is distinct from 'object'
    or input-array['activities','combination','timezone','availability','scheduleCondition','frequency','frequencyCondition',
      'purpose','method','allowSimilar','openToCategory','durationMinutes','headcount','region','budgetMax','sameGender']<>'{}'
    or coalesce(input->>'combination','all') not in ('all','any') or method_value<>'offline'
    or (purpose_value is not null and not exists(select 1 from app_private.intent_policies p
      where p.purpose=purpose_value and p.method=method_value and p.enabled))
    or not app_private.valid_intent_availability(slots,zone) or schedule not in ('unknown','flexible','preferred','required')
    or (schedule in ('preferred','required'))<>(jsonb_array_length(slots)>0)
    or frequency not in ('once','occasionally','weekly','several_weekly','undecided')
    or frequency_level not in ('unknown','flexible','preferred','required')
    or (frequency_level in ('required','preferred') and frequency='undecided')
    or (duration_value is not null and duration_value not between 15 and 480)
    or (size_value is not null and size_value not between 3 and 6)
    or (budget_value is not null and budget_value not between 0 and 10000000)
    or length(region_value)>30 or coalesce(region_value~'[0-9@/]' or region_value~'[[:cntrl:]]',false)
    then raise exception '활동과 만남 조건을 확인해 주세요.'; end if;
  return jsonb_build_object('activities',app_private.parse_intent_terms(input->'activities'),'combination',coalesce(input->>'combination','all'),
    'timezone',zone,'availability',slots,'scheduleCondition',schedule,'frequency',frequency,'frequencyCondition',frequency_level,
    'purpose',purpose_value,'method',method_value,'allowSimilar',coalesce((input->>'allowSimilar')::boolean,false),
    'openToCategory',coalesce((input->>'openToCategory')::boolean,false),'durationMinutes',duration_value,
    'headcount',size_value,'region',region_value,'budgetMax',budget_value,'sameGender',coalesce((input->>'sameGender')::boolean,false));
exception when invalid_text_representation or numeric_value_out_of_range then
  raise exception '활동과 만남 조건을 확인해 주세요.';
end $$;

create function app_private.intent_slots(slots jsonb,zone text,first_at timestamptz,last_at timestamptz) returns setof tstzrange
language sql stable set search_path='' as $$
  with values_by_day as (
    select (s->>'start')::timestamptz as s,(s->>'end')::timestamptz as e
    from jsonb_array_elements(slots) s where not s?'weekday'
    union all
    select (d::date+(s->>'startTime')::time) at time zone zone,(d::date+(s->>'endTime')::time) at time zone zone
    from jsonb_array_elements(slots) s cross join generate_series(
      (first_at at time zone zone)::date::timestamp,(last_at at time zone zone)::date::timestamp,interval '1 day') d
    where extract(isodow from d)::int=(s->>'weekday')::int
  ) select tstzrange(greatest(s,first_at),least(e,last_at),'[)')
  from values_by_day where greatest(s,first_at)<least(e,last_at)
$$;

create function app_private.intent_activity_score(a text[],b text[],a_all boolean,b_all boolean,similar_ok boolean,category_open boolean)
returns numeric language sql stable set search_path='' as $$
  with pairs as materialized (
    select x,y,case when x=y then 1::numeric
      when similar_ok then app_private.intent_activity_similarity(x,y)
      when category_open and exists(select 1 from app_private.intent_activities s join app_private.intent_activities t
        on s.category=t.category where s.id=x and t.id=y and s.active and t.active) then .25
      else 0::numeric end as quality
    from unnest(a) x cross join unnest(b) y
  ), accepted as (
    select x,y,case when quality>=.5 or category_open then quality else 0 end as quality from pairs
  ), by_wanted as (select max(quality) as score from accepted group by x),
     by_offered as (select max(quality) as score from accepted group by y)
  select least(coalesce((select case when a_all then min(score) else max(score) end from by_wanted),0),
               coalesce((select case when b_all then min(score) else max(score) end from by_offered),0))
$$;

create function app_private.intent_fit(i app_private.user_intents,terms jsonb,search jsonb,at_time timestamptz)
returns table(tier int,quality numeric,slot_score numeric,frequency_score numeric,reason text)
language sql stable set search_path='' as $$
  with inputs as (
    select array(select value from jsonb_array_elements_text(search->'keys')) as wanted,
      app_private.intent_keys(terms) as offered,coalesce((search->>'allowSimilar')::boolean,false) and i.allow_similar as similar_ok,
      coalesce((search->>'openToCategory')::boolean,false) or i.open_to_category as category_open,
      search->>'scheduleCondition' as schedule,search->>'frequency' as frequency,
      search->>'frequencyCondition' as frequency_condition,
      greatest(coalesce((search->>'durationMinutes')::int,0),coalesce(i.duration_minutes,0),15) as duration
  ), scores as (
    select *,app_private.intent_activity_score(wanted,offered,search->>'combination'='all',i.combination='all',
        similar_ok,category_open) as a,
      case when frequency='undecided' or i.frequency='undecided' or frequency_condition in ('unknown','flexible')
          or i.frequency_condition in ('unknown','flexible') then .5
        when frequency=i.frequency then 1 else 0 end as f,
      case when i.schedule_condition in ('preferred','required') and schedule in ('preferred','required') then
        case when exists(select 1 from
          app_private.intent_slots(search->'availability',search->>'timezone',at_time,at_time+interval '14 days') p
          cross join app_private.intent_slots(i.availability,i.timezone,at_time,at_time+interval '14 days') q
          where case when p&&q then upper(p*q)-lower(p*q)>=make_interval(mins=>duration) else false end) then 1 else 0 end
        when (schedule='required' and i.schedule_condition='flexible') or
             (i.schedule_condition='required' and schedule='flexible') then
          case when exists(select 1 from app_private.intent_slots(
            case when schedule='required' then search->'availability' else i.availability end,
            case when schedule='required' then search->>'timezone' else i.timezone end,
            at_time,at_time+interval '14 days') w where upper(w)-lower(w)>=make_interval(mins=>duration)) then .5 else 0 end
        else .5 end as s
    from inputs
  ) select case when a=1 then 3 when a>=.5 then 2 else 1 end,a,s,f,
    case when a=1 then 'same_activity' when a<.5 then 'open_category'
      when s=1 then 'related_schedule' else 'related_activity' end
  from scores
  where a>0 and i.method=search->>'method' and (search->>'purpose' is null or i.purpose=search->>'purpose')
    and (search->>'headcount' is null or (search->>'headcount')::int between i.min_people and i.max_people)
    and (search->>'region' is null or i.region is null or app_private.intent_normalize(i.region)=app_private.intent_normalize(search->>'region'))
    and case
      when schedule='required' and i.schedule_condition='required' then s=1
      when schedule='required' or i.schedule_condition='required' then
        schedule<>'unknown' and i.schedule_condition<>'unknown'
        and exists(select 1 from app_private.intent_slots(
          case when schedule='required' then search->'availability' else i.availability end,
          case when schedule='required' then search->>'timezone' else i.timezone end,
          at_time,at_time+interval '14 days') w where upper(w)-lower(w)>=make_interval(mins=>duration))
      else true end
    and ((frequency_condition<>'required' and i.frequency_condition<>'required') or
      frequency=i.frequency or (frequency_condition='flexible' and i.frequency_condition='required')
      or (frequency_condition='required' and i.frequency_condition='flexible'))
$$;

-- Keep one versioned weight set and use neutral .5 for missing soft inputs.
create function app_private.intent_rank(quality numeric,schedule numeric,frequency numeric,route numeric,intensity int,common numeric,lifestyle numeric,budget numeric) returns numeric
language sql immutable set search_path='' as $$
  select .35*quality + .18*schedule + .07*frequency + .15*coalesce(1-least(route,180)/180,.5)
    + .15*intensity/3 + .06*common + .02*lifestyle + .02*budget
$$;

create function app_private.intents_for(viewer uuid,target uuid,relationship text,search jsonb default null)
returns table(cards jsonb,marker jsonb,top_tier int,quality numeric,slot_score numeric,frequency_score numeric)
language sql stable set search_path='' as $$
  with audience as materialized (select app_private.intent_audience(viewer,target,relationship) as allowed), potential as materialized (
    select i,app_private.intent_terms(i.id) terms
    from audience a cross join app_private.user_intents i where a.allowed and i.user_id=target
      and i.status='active' and i.expires_at>app_private.clock() and app_private.intent_publishable(i,relationship)
  ), visible as materialized (
    select (p.i).id,(p.i).title,(p.i).intensity,(p.i).starts_at,(p.i).expires_at,
      app_private.intent_display(p.i)||
        case when fit.reason is not null then jsonb_build_object('reason',fit.reason) else '{}' end as card,
      coalesce(fit.tier,0) as tier,fit.quality,fit.slot_score,fit.frequency_score
    from potential p left join lateral app_private.intent_fit(p.i,p.terms,search,app_private.clock()) fit on search is not null
    where search is null or fit.tier is not null
    order by tier desc,fit.quality desc nulls last,fit.slot_score desc nulls last,fit.frequency_score desc nulls last,
      (p.i).intensity desc,(p.i).updated_at desc,(p.i).id limit 5
  ), sorted as (
    select *,row_number() over(order by v.tier desc,v.quality desc nulls last,v.slot_score desc nulls last,v.frequency_score desc nulls last,
      v.intensity desc,v.id) as seq from visible v
  )
  select (select coalesce(jsonb_agg(s.card order by s.seq),'[]') from sorted s),
    (select jsonb_build_object('title',title,'activity','other','intensity',intensity,'startsAt',starts_at,'endsAt',expires_at)
      from sorted where seq=1),
    (select tier from sorted where seq=1), (select s.quality from sorted s where seq=1),
    (select s.slot_score from sorted s where seq=1),(select s.frequency_score from sorted s where seq=1)
$$;

alter function public.app_query(text,jsonb) set schema app_private;
alter function app_private.app_query(text,jsonb) rename to app_query_v61;
revoke all on function app_private.app_query_v61(text,jsonb) from public,anon,authenticated,service_role;
create function public.app_query(action text,body jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare original jsonb; uid uuid:=auth.uid(); target uuid; active_intents jsonb;
begin
  original:=app_private.app_query_v61(action,body);
  if action<>'profile' or original is null or original='null' then return original; end if;
  target:=(body->>'id')::uuid;
  select coalesce(jsonb_agg(card order by (card->>'intensity')::int desc,card->>'title'),'[]') into active_intents
  from (select distinct value as card from (
    select cards from app_private.intents_for(uid,target,'new')
    union all select cards from app_private.intents_for(uid,target,'met')
  ) allowed cross join lateral jsonb_array_elements(cards) value) unique_intents;
  return original||jsonb_build_object('intents',coalesce(active_intents,'[]'));
end $$;
revoke all on function public.app_query(text,jsonb) from public,anon,service_role;
grant execute on function public.app_query(text,jsonb) to authenticated;

create or replace function public.friend_discovery(action text, body jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); old_friends boolean:=action='met'; gender_value text;
  same_gender boolean:=coalesce((body->>'sameGender')::boolean,false); time_limit int:=coalesce((body->>'minutes')::int,0);
  page_offset int:=coalesce((body->>'offset')::int,0); tag text:=nullif(body->>'tag','');
  desired text:=nullif(body->>'intentActivity',''); aid uuid:=nullif(body->>'activity','')::uuid;
  current_only boolean:=coalesce((body->>'available')::boolean,false);
  search jsonb;
  today date:=(app_private.clock() at time zone 'Asia/Seoul')::date; result jsonb;
begin
  if uid is null or not app_private.active(uid) or not app_private.can_discover(uid) then
    raise exception '인증된 E 모드에서 친구를 찾을 수 있어요.';
  end if;
  if length(body::text)>6800 or action not in ('new','met') or page_offset not between 0 and 480
    or time_limit not between 0 and 180 or length(tag)>64 then raise exception '검색 조건을 확인해 주세요.'; end if;
  perform app_private.limit_action(uid,'recommendations',45);
  if jsonb_typeof(body->'intent') is not null and body->'intent'<>'null' then
    search:=app_private.intent_search_input(body->'intent');
    same_gender:=same_gender or (search->>'sameGender')::boolean;
    search:=search||jsonb_build_object('keys',app_private.intent_keys(search->'activities'));
  end if;
  select gender into gender_value from public.profiles where user_id=uid;
  if aid is not null then
    perform app_private.require_experience(uid,'activities');
    if not exists(select 1 from app_private.activities a where a.id=aid and app_private.activity_visible(a))
      then raise exception '이 활동을 지금 확인할 수 없어요.'; end if;
  end if;

  with new_nearby as materialized (
    select nearby.user_id from public.user_locations l
    cross join public.app_config c join public.user_locations nearby
      on extensions.st_dwithin(l.point,nearby.point,c.prefilter_m)
    where not old_friends and l.user_id=uid and nearby.user_id<>uid
  ), viewer_mix as materialized (
    select p.gender,count(*)::numeric as shown
    from app_private.discovery_exposure e join public.profiles p on p.user_id=e.candidate
    where not same_gender and not old_friends and e.viewer=uid and e.day>=today-7 and e.day<today
      and p.gender in ('여성','남성')
    group by p.gender
  ), candidates as materialized (
    select p.*, app_private.minutes(uid,p.user_id) as route
    from public.profiles p
    where p.user_id<>uid and not app_private.discovery_blocked(uid,p.user_id) and (not same_gender or (gender_value in ('여성','남성') and p.gender=gender_value))
      and (case when old_friends then app_private.met(uid,p.user_id)
        else p.user_id in (select user_id from new_nearby) and app_private.receptive(p.user_id)
          and app_private.eligible(uid,p.user_id) end)
      and (tag is null or exists(select 1 from public.user_interests u where u.user_id=p.user_id and u.interest_id=tag))
      and (aid is null or exists(select 1 from app_private.activity_saves s
        where s.activity_id=aid and s.user_id=p.user_id and s.public_interest))
  ), ranked as materialized (
    select p.user_id,coalesce((selected.marker->>'intensity')::int,i.intensity,0) as intensity,
      coalesce(selected.top_tier,0) as tier,
      case when search is not null then app_private.intent_rank(selected.quality,selected.slot_score,selected.frequency_score,p.route,
        (selected.marker->>'intensity')::int,least(common.total,4)/4,
          coalesce(lifestyle.overlap,.5),case
            when search->>'budgetMax' is null or selected.cards#>>'{0,budgetMax}' is null then .5
            when (selected.cards#>>'{0,budgetMax}')::int <= (search->>'budgetMax')::int then 1 else 0 end)
      else
      .43*(1-least(coalesce(p.route,180),180)::numeric/180)
      + .21*least(common.total,4)/4
      + .08*least(shared.total,2)/2
      + .08*(1-least(abs(app_private.age(uid)-app_private.age(p.user_id)),3)::numeric/3)
      + coalesce(.027*coalesce((selected.marker->>'intensity')::int,i.intensity)
        + case when i.starts_at<=app_private.clock()+interval '2 hours' then .04 else 0 end
        + case when i.activity=desired then .035 else 0 end,0)
      end
      + case when exposure.total=0 then .025 else 0 end
      - .10*least(exposure.total,14)/14
      - .025*greatest(0,coalesce(mix.shown*2/nullif((select sum(shown) from viewer_mix),0),1)-1) as score,
      jsonb_build_object('id',p.user_id,'nickname',p.nickname,'age',app_private.age(p.user_id),'photo',p.photo_path,
        'region',app_private.public_life_zone(p.region),'bio',p.bio,'verified',true,
        'minutes',case when p.route<=180 then ceil(p.route::numeric/30)*30 end,
        'interests',all_tags.labels,'commonInterests',common.labels,'commonActivities',shared.labels,
        'intent',case when desired is not null then app_private.intent_card(i)-'scope'
          when i.intensity=(selected.marker->>'intensity')::int and search is null
            and selected.cards->0->>'startsAt'=to_jsonb(i.starts_at)#>>'{}' then app_private.intent_card(i)-'scope'
          else selected.marker end,'intents',coalesce(selected.cards,'[]')) as card
    from candidates p left join viewer_mix mix on mix.gender=p.gender
    left join app_private.meeting_intents i on i.user_id=p.user_id and i.ends_at>app_private.clock()
      and (i.scope='all' or i.scope=action)
    left join lateral app_private.intents_for(uid,p.user_id,action,search) selected on true
    cross join lateral (select avg(case when own.value=peer.value then 1::numeric else 0 end) as overlap
      from app_private.lifestyle_fields peer join app_private.lifestyle_fields own on own.user_id=uid and own.field=peer.field
      where search is not null and peer.user_id=p.user_id and peer.shared) lifestyle
    cross join lateral (select coalesce(jsonb_agg(a.label order by a.label),'[]') labels from public.user_interests t
      join public.interests a on a.id=t.interest_id where t.user_id=p.user_id) all_tags
    cross join lateral (select count(*)::numeric total,coalesce(jsonb_agg(a.label order by a.label),'[]') labels
      from public.user_interests t join public.user_interests v using(interest_id)
      join public.interests a on a.id=t.interest_id where t.user_id=p.user_id and v.user_id=uid) common
    cross join lateral (select count(*)::numeric total,coalesce(jsonb_agg(a.title order by a.title),'[]') labels
      from app_private.activity_saves t join app_private.activity_saves v using(activity_id)
      join app_private.activities a on a.id=t.activity_id where t.user_id=p.user_id and v.user_id=uid
        and t.public_interest and app_private.activity_visible(a)) shared
    cross join lateral (select count(*)::numeric total from app_private.discovery_exposure e
      where e.candidate=p.user_id and e.day>=today-7 and e.day<today) exposure
    where (time_limit=0 or p.route<=time_limit)
      and (search is null or selected.top_tier is not null)
      and (desired is null or i.activity=desired)
      and (not current_only or selected.marker is not null or i.user_id is not null or (not old_friends and exists(
        select 1 from app_private.availability_windows w where w.user_id=p.user_id and w.scope='friends'
        and w.ends_at>app_private.clock() and w.starts_at<app_private.clock()+interval '72 hours')))
    order by tier desc,score desc,p.user_id limit 25 offset page_offset
  ), page as materialized (select * from ranked order by tier desc,score desc,user_id limit 24),
  exposures as (
    insert into app_private.discovery_exposure(day,viewer,candidate,intensity)
    select today,uid,user_id,intensity from page on conflict do nothing returning 1
  )
  select jsonb_build_object('now',app_private.clock(),'people',coalesce((select jsonb_agg(card||jsonb_build_object('story',app_private.story_visible(uid,user_id,action)) order by tier desc,score desc,user_id) from page),'[]'),
    'nextOffset',case when (select count(*) from ranked)>24 and page_offset<480 then page_offset+24 end,
    'checkingRoutes',not old_friends and not app_private.mock() and exists(
      select 1 from app_private.transit_pairs(uid) p where app_private.route_pair_state(p.a_id,p.b_id)='checking'))
  into result;
  if page_offset=0 then
    perform app_private.event(uid,case when same_gender then 'same_gender_discovery_viewed' else 'friend_discovery_viewed' end);
  end if;
  return result;
end $$;

revoke execute on all functions in schema app_private from public,anon,authenticated;


-- Suggest nearby demand only when at least three eligible people independently share the activity.
-- Keep the public catalog free of counts and account references.
alter function app_private.intent_catalog_snapshot(uuid,boolean) rename to intent_catalog_snapshot_v62;
create function app_private.intent_catalog_snapshot(uid uuid,manage boolean) returns jsonb
language sql stable set search_path='' as $$
  with owner_preferences as (
    select (app_private.clock() at time zone 'Asia/Seoul') as local_time,
      (select f.value from app_private.lifestyle_fields f where f.user_id=uid and f.field='setting') as setting,
      (select f.value from app_private.lifestyle_fields f where f.user_id=uid and f.field='schedule') as schedule
  ), recent as (
    select a.id,max(i.updated_at) as last_used
    from app_private.user_intents i join app_private.user_intent_activities t on t.intent_id=i.id
    join app_private.intent_activities a on a.id=coalesce(t.activity_id,app_private.intent_activity_id(t.custom_label)) and a.active
    where not manage and i.user_id=uid and i.status<>'deleted'
    group by a.id order by last_used desc,a.id limit 6
  ), eligible_nearby as materialized (
    select n.user_id from public.user_locations origin cross join public.app_config c
    join public.user_locations n on extensions.st_dwithin(origin.point,n.point,c.prefilter_m)
    where not manage and origin.user_id=uid and uid<>n.user_id and app_private.intent_audience(uid,n.user_id,'new')
  ), nearby as (
    select a.id from eligible_nearby n join app_private.user_intents i on i.user_id=n.user_id
      and i.status='active' and i.expires_at>app_private.clock() and app_private.intent_publishable(i,'new')
    join app_private.user_intent_activities t on t.intent_id=i.id
    join app_private.intent_activities a on a.id=coalesce(t.activity_id,app_private.intent_activity_id(t.custom_label)) and a.active
    group by a.id having count(distinct i.user_id)>=3 order by a.id limit 6
  )
  select app_private.intent_catalog_snapshot_v62(uid,manage)||case when manage then '{}'::jsonb else
    jsonb_build_object('recentActivityIds',array(select id from recent order by last_used desc,id),
      'nearbyActivityIds',array(select id from nearby),
      'timelyActivityIds',array(select id from unnest(case
        when p.setting='indoors' then array['cafe-study','board-games','exhibition']
        when p.setting='outdoors' then array['walk','running','photography']
        when p.schedule like '%Evening' or extract(hour from p.local_time)>=17 then array['meal','walk','movie']
        when p.schedule like 'weekend%' or extract(isodow from p.local_time)>=6 then array['exhibition','photography','walk']
        else array['cafe-study','meal','walk']
        end) with ordinality v(id,n)
        where exists(select 1 from app_private.intent_activities a where a.id=v.id and a.active) order by n))
    end
  from owner_preferences p
$$;
revoke execute on function app_private.intent_catalog_snapshot(uuid,boolean) from public,anon,authenticated,service_role;
