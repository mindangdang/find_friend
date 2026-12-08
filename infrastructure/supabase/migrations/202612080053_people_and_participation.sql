create function app_private.v82_composition(groups jsonb) returns jsonb
language sql immutable set search_path='' as $$
  select case when sum((item->>'count')::int)>=8 and min((item->>'count')::int)>=3
    then jsonb_agg(item->>'label' order by (item->>'count')::int desc,item->>'label') end
    from jsonb_array_elements(groups) item
$$;

create function app_private.v82_program_summary(c app_private.experience_cohorts) returns jsonb
language sql stable set search_path='' as $$
  with confirmed as materialized (
    select m.uid from app_private.experience_members m where m.cohort=c.id and m.state='CONFIRMED'
      and m.agreed=c.version and app_private.active(m.uid)
  ), current_members as materialized (
    select uid from confirmed where c.status in ('RECRUITING','CLOSED')
  ), attendance as materialized (
    select a.uid,a.source,s.ends_at from app_private.experience_attendance a
    join app_private.experience_sessions s on s.id=a.session
    where s.cohort=c.id and s.ends_at<=app_private.clock() and c.status not in ('CANCELLED','DRAFT')
  ), composition as (
    select case when v.aggregate_age then app_private.age(m.uid)/10*10 end age_band,
      case when v.aggregate_gender and p.gender<>'미공개' then p.gender end gender
    from current_members m join public.profiles p on p.user_id=m.uid
    join app_private.v82_preferences v on v.uid=m.uid
    join app_private.experience_members r on r.cohort=c.id and r.uid=m.uid
      and r.preview and c.experiment<>'A'
  )
  select jsonb_build_object('currentMembers',(select count(*) from current_members),
    'applicants',(select count(*) from app_private.experience_members m where m.cohort=c.id
      and m.agreed=c.version and app_private.experience_state(m) in ('APPROVAL_PENDING','WAITING_TERMS','PAYMENT_PENDING')),
    'confirmed',(select count(*) from confirmed),
    'attended',(select count(distinct uid) from attendance where source='HOST'),
    'active30',(select count(distinct a.uid) from attendance a join current_members m using(uid)
      where a.source='HOST' and a.ends_at>app_private.clock()-interval '30 days'),
    'ageBands',(select app_private.v82_composition(jsonb_agg(jsonb_build_object('label',g.age_band||'대','count',g.total)))
      from (select age_band,count(*) total from composition where age_band is not null group by age_band) g),
    'genders',(select app_private.v82_composition(jsonb_agg(jsonb_build_object('label',g.gender,'count',g.total)))
      from (select gender,count(*) total from composition where gender is not null group by gender) g))
$$;

create function app_private.v82_people_scope(viewer uuid,target uuid,scope text,sid uuid) returns boolean
language sql stable set search_path='' as $$
  select app_private.experience_pair(viewer,target) and case scope
    when 'global' then app_private.v7_pair(viewer,target)
      and exists(select 1 from app_private.v7_preferences where user_id=target and discoverable)
    when 'friends' then app_private.v7_met(viewer,target)
    when 'community' then app_private.member(viewer,sid) and app_private.member(target,sid)
      and app_private.open_group(sid) and exists(select 1 from app_private.v7_preferences where user_id=target and discoverable)
    when 'program' then app_private.experience_preview(sid,viewer,target)
    when 'attended' then app_private.experience_shared(sid,viewer,target) and exists(
      select 1 from app_private.experience_sessions s join app_private.experience_cohorts c on c.id=s.cohort
      join app_private.experience_programs p on p.id=c.program and app_private.v82_partner_public(p.partner)
      join app_private.experience_members m on m.cohort=c.id and m.uid=target and m.preview and m.agreed=c.version
      where s.id=sid and c.experiment<>'A')
    else false end
$$;

create function app_private.v82_person(viewer uuid,target uuid,scope text) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('id',p.user_id,'nickname',p.nickname,'photo',p.photo_path,'region',p.region,'bio',p.bio,
    'age',case when v.show_age then app_private.age(p.user_id) end,
    'lifestyle',app_private.lifestyle_public(viewer,target),
    'minutes',case when scope='global' then app_private.minutes(viewer,p.user_id) end,
    'interests',coalesce((select jsonb_agg(i.label order by i.label) from public.user_interests u
      join public.interests i on i.id=u.interest_id where u.user_id=p.user_id),'[]'),
    'common',coalesce((select jsonb_agg(i.label order by i.label) from public.user_interests u
      join public.user_interests me on me.interest_id=u.interest_id and me.user_id=viewer
      join public.interests i on i.id=u.interest_id where u.user_id=p.user_id),'[]'),
    'direct',coalesce((select jsonb_agg(x order by x) from unnest(v.direct_purpose) x
      where app_private.v82_direct_allowed(viewer,p.user_id,x)),'[]'),
    'group',app_private.v7_profile(viewer,p.user_id) is not null and
      (coalesce(v7.other_activities,false) or exists(select 1 from app_private.v7_offers(viewer,p.user_id,null,null,3))),
    'met',app_private.v7_met(viewer,p.user_id),
    'saved',exists(select 1 from app_private.v82_saved_people where owner=viewer and peer=p.user_id and exists(
      select 1 from app_private.v7_preferences where user_id=p.user_id and discoverable)))
  from public.profiles p left join app_private.v82_preferences v on v.uid=p.user_id
  left join app_private.v7_preferences v7 on v7.user_id=p.user_id where p.user_id=target
$$;

create function public.v82_people(action text,body jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare who uuid:=auth.uid(); sid uuid:=(body->>'scopeId')::uuid; target uuid:=(body->>'person')::uuid;
  scope_name text:=coalesce(body->>'scope','global'); pref app_private.v82_preferences;
  min_age int:=(body->>'minAge')::int; max_age int:=(body->>'maxAge')::int; max_minutes int:=(body->>'maxMinutes')::int;
  filter_region text:=app_private.intent_normalize(coalesce(body->>'region',''));
  purpose text:=body->>'purpose'; active_only boolean:=coalesce(body->'activeOnly'='true'::jsonb,false); words text[]; offset_rows int:=coalesce((body->>'offset')::int,0);
begin
  if not coalesce(app_private.active(who),false) then raise exception '가입 및 인증을 완료해 주세요.'; end if;
  if jsonb_typeof(body) is distinct from 'object' or length(body::text)>2000
    or scope_name not in ('global','friends','community','program','attended','saved')
    or offset_rows not between 0 and 990 or min_age not between 19 and 120 or max_age not between 19 and 120
    or min_age>max_age or max_minutes not between 5 and 120 then raise exception '검색 조건을 확인해 주세요.'; end if;
  if action in ('settings','save_settings') then
    if action='save_settings' then
      perform app_private.lock_state();
      perform app_private.limit_action(who,'v82_people_settings',30);
      if jsonb_typeof(body->'direct') is distinct from 'array'
        or jsonb_typeof(body->'showAge') is distinct from 'boolean'
        or jsonb_typeof(body->'aggregateAge') is distinct from 'boolean'
        or jsonb_typeof(body->'aggregateGender') is distinct from 'boolean' then raise exception '공개 설정을 확인해 주세요.'; end if;
      insert into app_private.v82_preferences values(who,
        array(select distinct x from jsonb_array_elements_text(body->'direct') x where x is not null),
        (body->>'showAge')::boolean,(body->>'aggregateAge')::boolean,(body->>'aggregateGender')::boolean)
        on conflict(uid) do update set direct_purpose=excluded.direct_purpose,show_age=excluded.show_age,
          aggregate_age=excluded.aggregate_age,aggregate_gender=excluded.aggregate_gender;
    end if;
    select * into pref from app_private.v82_preferences where uid=who;
    return jsonb_build_object('direct',coalesce(pref.direct_purpose,'{}'),
      'showAge',coalesce(pref.show_age,false),'aggregateAge',coalesce(pref.aggregate_age,false),
      'aggregateGender',coalesce(pref.aggregate_gender,false));
  end if;
  if action='save' then
    perform app_private.lock_state();
    perform app_private.limit_action(who,'v82_people_save',50);
    if body->'enabled'='true'::jsonb then
      if app_private.v82_people_scope(who,target,'global',null) is distinct from true then
        raise exception '전체 탐색에 공개된 사람만 저장할 수 있어요.';
      end if;
      if (select count(*) from app_private.v82_saved_people where owner=who)>=100
        and not exists(select 1 from app_private.v82_saved_people where owner=who and peer=target) then
        raise exception '저장한 사람은 최대 100명까지 볼 수 있어요.';
      end if;
      insert into app_private.v82_saved_people values(who,target) on conflict do nothing;
    elsif body->'enabled'='false'::jsonb then
      delete from app_private.v82_saved_people where owner=who and peer=target;
    else raise exception '저장 요청을 확인해 주세요.'; end if;
    return 'true';
  end if;
  if action<>'search' or action is null then raise exception '사람 검색 요청을 확인해 주세요.'; end if;
  if target=who then return '[]'; end if;
  perform app_private.limit_action(who,'v82_people_search',100);
  words:=array(select distinct token from regexp_split_to_table(lower(left(coalesce(body->>'query',''),120)),
    '[^[:alnum:]가-힣]+') token where length(token)>=2 limit 12);
  return coalesce((
    with candidates as (
      select user_id uid from app_private.v7_preferences where scope_name='global' and discoverable
      union all select peer from app_private.v82_saved_people where scope_name='saved' and owner=who
      union all select uid from app_private.experience_members where scope_name='program' and cohort=sid and preview and state='CONFIRMED'
      union all select uid from app_private.experience_attendance where scope_name='attended' and session=sid and source='HOST'
      union all select user_id from public.group_members where scope_name='community' and group_id=sid and left_at is null
      union all select id from jsonb_array_elements(app_private.v7_friend_list(who)) item
        cross join lateral (select (item->>'id')::uuid id) f where scope_name='friends'
    ), eligible as materialized (
      select p.user_id,p.nickname,
        (select count(*) from unnest(words) w where strpos(lower(concat_ws(' ',p.nickname,p.bio,p.region,
          (select string_agg(i.label,' ') from public.user_interests ui join public.interests i on i.id=ui.interest_id
           where ui.user_id=p.user_id))),w)>0) rank
      from candidates t join public.profiles p on p.user_id=t.uid
      left join app_private.v82_preferences v on v.uid=p.user_id
      where (target is null or target=p.user_id)
        and app_private.v82_people_scope(who,p.user_id,case when scope_name='saved' then 'global' else scope_name end,sid)
        and (not active_only or scope_name='program' and exists(
          select 1 from app_private.experience_attendance a join app_private.experience_sessions s on s.id=a.session
          where s.cohort=sid and a.uid=p.user_id and a.source='HOST' and s.ends_at<=app_private.clock()
            and s.ends_at>app_private.clock()-interval '30 days'))
        and (filter_region='' or app_private.intent_normalize(p.region)=filter_region)
        and (min_age is null and max_age is null or v.show_age and app_private.age(p.user_id) between coalesce(min_age,19) and coalesce(max_age,120))
        and (max_minutes is null or app_private.minutes(who,p.user_id)<=max_minutes)
        and (purpose is null or app_private.v82_direct_allowed(who,p.user_id,purpose)
          or exists(select 1 from app_private.v7_offers(who,p.user_id,null,purpose,3)))
    )
    select jsonb_agg(app_private.v82_person(who,r.user_id,scope_name) order by r.rank desc,r.nickname,r.user_id)
    from (select * from eligible where cardinality(words)=0 or rank>0
      order by rank desc,nickname,user_id limit 30 offset offset_rows) r),'[]');
end $$;
revoke all on function public.v82_people(text,jsonb) from public,anon,authenticated;
grant execute on function public.v82_people(text,jsonb) to authenticated;

-- The summary has no per-viewer or demographic filter. Disclosure is scoped to the public cohort.
create function public.experience_summary(cohort_id uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select app_private.v82_program_summary(c) from app_private.experience_cohorts c
    where c.id=cohort_id and app_private.experience_public(c)
$$;
revoke all on function public.experience_summary(uuid) from public,anon,authenticated;
grant execute on function public.experience_summary(uuid) to anon,authenticated;
