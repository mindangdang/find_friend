create table app_private.social_stories (
  user_id uuid primary key references public.profiles on delete cascade,
  id uuid not null default gen_random_uuid() unique,
  text text check(text is null or char_length(text) between 1 and 80),
  scope text not null check(scope in ('new','met','all')),
  created_at timestamptz not null,
  expires_at timestamptz not null,
  check(expires_at=created_at+interval '24 hours')
);
create index social_stories_expiry on app_private.social_stories(expires_at);

create table app_private.story_report_evidence (
  report_id uuid primary key references public.reports on delete cascade,
  story_id uuid not null,
  reporter uuid not null references public.profiles on delete cascade,
  text text not null,
  expires_at timestamptz not null,
  unique(story_id,reporter)
);
create index story_evidence_expiry on app_private.story_report_evidence(expires_at);
alter table app_private.social_stories enable row level security;
alter table app_private.story_report_evidence enable row level security;
revoke all on app_private.social_stories, app_private.story_report_evidence from public,anon,authenticated;

create function app_private.story_card(s app_private.social_stories) returns jsonb
language sql stable set search_path='' as $$
  select case when s.text is not null and s.expires_at>app_private.clock() then
    jsonb_build_object('id',s.id,'text',s.text,'expiresAt',s.expires_at) end
$$;

create function app_private.story_visible(viewer uuid,target uuid,audience text default null) returns jsonb
language sql stable set search_path='' as $$
  select app_private.story_card(s)
  from app_private.social_stories s join public.private_user_data u using(user_id)
  where s.user_id=target and u.social_mode='I' and app_private.active(target)
    and app_private.active(viewer) and not app_private.discovery_blocked(viewer,target)
    and ((audience is distinct from 'met' and s.scope in ('new','all') and app_private.can_discover(viewer)
        and app_private.receptive(target) and app_private.eligible(viewer,target))
      or (audience is distinct from 'new' and s.scope in ('met','all') and app_private.met(viewer,target)))
$$;

create function public.social_story(action text,body jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); t timestamptz:=app_private.clock(); note text; audience text;
  story app_private.social_stories; target uuid; report uuid; card jsonb; category text;
begin
  if uid is null or not app_private.active(uid) then raise exception '가입 및 인증을 완료해 주세요.'; end if;
  if length(body::text)>600 then raise exception '입력 항목을 확인해 주세요.'; end if;
  if action in ('set','clear','report') then perform app_private.lock_state(); end if;
  if action='get' then
    perform app_private.limit_action(uid,'story_read',90);
  elsif action='view' then
    perform app_private.limit_action(uid,'story_view',90);
    return app_private.story_visible(uid,(body->>'id')::uuid);
  elsif action='set' then
    perform app_private.limit_action(uid,'story_write',6);
    if not exists(select 1 from public.private_user_data where user_id=uid and social_mode='I') then
      raise exception 'I 모드에서 스토리를 작성할 수 있어요.';
    end if;
    note:=trim(regexp_replace(coalesce(body->>'text',''),'[[:space:]]+',' ','g'));
    audience:=body->>'scope';
    if char_length(note) not between 1 and 80 or audience is null or audience not in ('new','met','all') then
      raise exception '80자 이내의 메시지와 공개 범위를 확인해 주세요.';
    end if;
    if note ~* '(https?://|www[.]|[[:alnum:]_.+-]+@[[:alnum:].-]+|([0-9][ .()-]*){7,}|[가-힣]+(로|길)[ ]*[0-9]+|[가-힣]+(동|리)[ ]+[0-9]+[-][0-9]+)' then
      raise exception '연락처, 링크, 상세 주소는 스토리에 올릴 수 없어요.';
    end if;
    insert into app_private.social_stories as s(user_id,text,scope,created_at,expires_at)
      values(uid,note,audience,t,t+interval '24 hours')
      on conflict(user_id) do update set text=excluded.text,scope=excluded.scope,
      id=case when s.expires_at<=t then excluded.id else s.id end,
      created_at=case when s.expires_at<=t then t else s.created_at end,
      expires_at=case when s.expires_at<=t then excluded.expires_at else s.expires_at end
      where (s.text,s.scope) is distinct from (excluded.text,excluded.scope) or s.expires_at<=t;
  elsif action='clear' then
    perform app_private.limit_action(uid,'story_write',6);
    update app_private.social_stories set text=null where user_id=uid and text is not null;
  elsif action='report' then
    perform app_private.limit_action(uid,'story_report',6);
    target:=(body->>'id')::uuid;
    category:=body->>'category';
    if category is null or category not in ('스팸','성희롱','개인정보 침해','괴롭힘 및 기타') then
      raise exception '신고 사유를 선택해 주세요.';
    end if;
    card:=app_private.story_visible(uid,target);
    if uid=target or card is null or card->>'id' is distinct from body->>'storyId' then
      raise exception '지금 확인할 수 있는 스토리가 아니에요.';
    end if;
    if not exists(select 1 from app_private.story_report_evidence where story_id=(card->>'id')::uuid and reporter=uid) then
      insert into public.reports(reporter,target_user,reason,created_at)
        values(uid,target,'스토리 · '||category,t) returning id into report;
      insert into app_private.story_report_evidence values(report,(card->>'id')::uuid,uid,card->>'text',t+interval '90 days');
    end if;
    return jsonb_build_object('ok',true);
  else
    raise exception '지원하지 않는 요청이에요.';
  end if;
  select * into story from app_private.social_stories where user_id=uid;
  return jsonb_build_object('now',t,'story',app_private.story_card(story)||jsonb_build_object('scope',story.scope),
    'canPost',exists(select 1 from public.private_user_data where user_id=uid and social_mode='I'));
end $$;

create trigger social_story_discovery_revision after insert or update or delete on app_private.social_stories
  for each row execute function app_private.notify_intent_revision();
create trigger social_story_mode_revision after update of social_mode on public.private_user_data
  for each row when (old.social_mode is distinct from new.social_mode) execute function app_private.notify_intent_revision();

create function app_private.clean_social_stories() returns void
language sql set search_path='' as $$
  delete from app_private.social_stories where expires_at<=app_private.clock();
  delete from app_private.story_report_evidence where expires_at<=app_private.clock();
$$;
select cron.schedule('social-story-retention','17 * * * *','select app_private.clean_social_stories()');

revoke execute on function app_private.story_card(app_private.social_stories),
  app_private.story_visible(uuid,uuid,text),app_private.clean_social_stories() from public,anon,authenticated;
revoke execute on function public.social_story(text,jsonb) from public,anon;
grant execute on function public.social_story(text,jsonb) to authenticated;

create or replace function public.friend_discovery(action text, body jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); old_friends boolean:=action='met'; gender_value text;
  same_gender boolean:=coalesce((body->>'sameGender')::boolean,false); time_limit int:=coalesce((body->>'minutes')::int,0);
  page_offset int:=coalesce((body->>'offset')::int,0); tag text:=nullif(body->>'tag','');
  desired text:=nullif(body->>'intentActivity',''); aid uuid:=nullif(body->>'activity','')::uuid;
  current_only boolean:=coalesce((body->>'available')::boolean,false);
  today date:=(app_private.clock() at time zone 'Asia/Seoul')::date; result jsonb;
begin
  if uid is null or not app_private.active(uid) or not app_private.can_discover(uid) then
    raise exception '인증된 E 모드에서 친구를 찾을 수 있어요.';
  end if;
  if length(body::text)>1200 or action not in ('new','met') or page_offset not between 0 and 480
    or time_limit not between 0 and 180 or length(tag)>64 then raise exception '검색 조건을 확인해 주세요.'; end if;
  perform app_private.limit_action(uid,'recommendations',45);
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
    select p.user_id,coalesce(i.intensity,0) as intensity,
      .43*(1-least(coalesce(p.route,180),180)::numeric/180)
      + .21*least(common.total,4)/4
      + .08*least(shared.total,2)/2
      + .08*(1-least(abs(app_private.age(uid)-app_private.age(p.user_id)),3)::numeric/3)
      + coalesce(.027*i.intensity
        + case when i.starts_at<=app_private.clock()+interval '2 hours' then .04 else 0 end
        + case when i.activity=desired then .035 else 0 end,0)
      + case when exposure.total=0 then .025 else 0 end
      - .10*least(exposure.total,14)/14
      - .025*greatest(0,coalesce(mix.shown*2/nullif((select sum(shown) from viewer_mix),0),1)-1) as score,
      jsonb_build_object('id',p.user_id,'nickname',p.nickname,'age',app_private.age(p.user_id),'photo',p.photo_path,
        'region',app_private.public_life_zone(p.region),'bio',p.bio,'verified',true,
        'minutes',case when p.route<=180 then ceil(p.route::numeric/30)*30 end,
        'interests',all_tags.labels,'commonInterests',common.labels,'commonActivities',shared.labels,
        'intent',app_private.intent_card(i)-'scope') as card
    from candidates p left join viewer_mix mix on mix.gender=p.gender
    left join app_private.meeting_intents i on i.user_id=p.user_id and i.ends_at>app_private.clock()
      and (i.scope='all' or i.scope=action)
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
      and (desired is null or i.activity=desired)
      and (not current_only or i.user_id is not null or (not old_friends and exists(
        select 1 from app_private.availability_windows w where w.user_id=p.user_id and w.scope='friends'
        and w.ends_at>app_private.clock() and w.starts_at<app_private.clock()+interval '72 hours')))
    order by score desc,p.user_id limit 25 offset page_offset
  ), page as materialized (select * from ranked order by score desc,user_id limit 24),
  exposures as (
    insert into app_private.discovery_exposure(day,viewer,candidate,intensity)
    select today,uid,user_id,intensity from page on conflict do nothing returning 1
  )
  select jsonb_build_object('now',app_private.clock(),'people',coalesce((select jsonb_agg(card||jsonb_build_object('story',app_private.story_visible(uid,user_id,action)) order by score desc,user_id) from page),'[]'),
    'nextOffset',case when (select count(*) from ranked)>24 and page_offset<480 then page_offset+24 end,
    'checkingRoutes',not old_friends and not app_private.mock() and exists(
      select 1 from app_private.transit_pairs(uid) p where app_private.route_pair_state(p.a_id,p.b_id)='checking'))
  into result;
  if page_offset=0 then
    perform app_private.event(uid,case when same_gender then 'same_gender_discovery_viewed' else 'friend_discovery_viewed' end);
  end if;
  return result;
end $$;
