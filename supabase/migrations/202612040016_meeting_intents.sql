alter table public.app_config drop constraint app_config_transit_max_check;
update public.app_config set transit_max=180;
alter table public.app_config alter column transit_max set default 180,
  add constraint app_config_transit_max_check check(transit_max=180);

create table app_private.meeting_intents (
  user_id uuid primary key references public.profiles on delete cascade,
  intensity int not null check(intensity between 1 and 3),
  activity text not null check(activity in ('meet','food','coffee','fitness','run','pc','walk','movie','study','popup')),
  scope text not null check(scope in ('new','met','all')),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  updated_at timestamptz not null,
  check(ends_at>starts_at)
);
create index meeting_intents_due on app_private.meeting_intents(ends_at);
alter table app_private.meeting_intents enable row level security;

create table app_private.discovery_exposure (
  day date not null,
  viewer uuid references public.profiles on delete cascade,
  candidate uuid references public.profiles on delete cascade,
  intensity int not null check(intensity between 0 and 3),
  primary key(day,viewer,candidate)
);
create index discovery_exposure_rank on app_private.discovery_exposure(candidate,day);
alter table app_private.discovery_exposure enable row level security;

create index meeting_checkin_history on public.meeting_checkins(user_id,meeting_id,version) where status='CHECKED_IN';

create function app_private.met_in_group(a uuid,b uuid,gid uuid) returns boolean
language sql stable set search_path='' as $$
  select a<>b and app_private.active(a) and app_private.active(b) and not app_private.pair_blocked(a,b)
    and app_private.member(a,gid) and app_private.member(b,gid)
    and exists(select 1 from public.meetings m
      join public.meeting_checkins ca on (ca.meeting_id,ca.version)=(m.id,m.version) and ca.user_id=a and ca.status='CHECKED_IN'
      join public.meeting_checkins cb on (cb.meeting_id,cb.version)=(m.id,m.version) and cb.user_id=b and cb.status='CHECKED_IN'
      where m.group_id=gid and m.verified_at is not null)
$$;

create function app_private.met(a uuid,b uuid) returns boolean language sql stable set search_path='' as $$
  select exists(select 1 from public.group_members g where g.user_id=a and g.left_at is null
    and app_private.met_in_group(a,b,g.group_id))
$$;

create or replace function public.can_read_profile(uid uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select auth.uid() is not null and (auth.uid()=uid or app_private.visible_person(auth.uid(),uid)
    or (app_private.can_discover(auth.uid()) and app_private.met(auth.uid(),uid)))
$$;

create or replace function app_private.profile_card(viewer uuid,target uuid) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('id',p.user_id,'nickname',p.nickname,'age',app_private.age(p.user_id),'photo',p.photo_path,
    'bio',p.bio,'region',app_private.public_life_zone(p.region),'verified',true,
    'minutes',ceil(app_private.minutes(viewer,target)::numeric/30)*30,
    'interests',coalesce((select jsonb_agg(i.label order by i.label) from public.user_interests u
      join public.interests i on i.id=u.interest_id where u.user_id=target),'[]'::jsonb),
    'commonInterests',coalesce((select jsonb_agg(i.label order by i.label) from public.user_interests u
      join public.user_interests v on v.interest_id=u.interest_id and v.user_id=viewer
      join public.interests i on i.id=u.interest_id where u.user_id=target),'[]'::jsonb))
  from public.profiles p where p.user_id=target and app_private.eligible(viewer,target)
$$;

create function app_private.intent_card(i app_private.meeting_intents) returns jsonb language sql stable set search_path='' as $$
  select case when i.ends_at>app_private.clock() then jsonb_build_object('intensity',i.intensity,'activity',i.activity,
    'scope',i.scope,'startsAt',i.starts_at,'endsAt',i.ends_at) end
$$;

create function public.meeting_intent(action text, body jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); t timestamptz:=app_private.clock(); start_time timestamptz;
  end_time timestamptz; boundary timestamp:=t at time zone 'Asia/Seoul'; i app_private.meeting_intents;
begin
  if uid is null or not app_private.active(uid) then raise exception '가입 및 인증을 완료해 주세요.'; end if;
  if length(body::text)>1000 then raise exception '입력 항목을 확인해 주세요.'; end if;
  if action='get' then
    perform app_private.limit_action(uid,'meeting_intent_read',60);
  elsif action='clear' then
    perform app_private.limit_action(uid,'meeting_intent_clear',12);
    delete from app_private.meeting_intents where user_id=uid;
  elsif action='set' then
    perform app_private.limit_action(uid,'meeting_intent_write',6);
    start_time:=case when body->>'preset'='custom' then coalesce((body->>'startsAt')::timestamptz,t) else t end;
    end_time:=case body->>'preset'
      when 'now' then t+interval '2 hours'
      when 'tonight' then (date_trunc('day',boundary)+interval '1 day') at time zone 'Asia/Seoul'
      when 'tomorrow' then (date_trunc('day',boundary)+interval '2 days') at time zone 'Asia/Seoul'
      when 'weekend' then (date_trunc('week',boundary)+interval '7 days') at time zone 'Asia/Seoul'
      when 'custom' then (body->>'endsAt')::timestamptz end;
    if start_time is null or end_time is null or start_time<t-interval '1 minute'
      or end_time<=greatest(t,start_time) or end_time>t+interval '14 days'
      or coalesce((body->>'intensity')::int,0) not between 1 and 3 then
      raise exception '희망 강도와 14일 이내의 공개 시간을 확인해 주세요.';
    end if;
    if app_private.can_discover(uid) and body->>'scope'<>'met' then
      raise exception 'E 모드에서는 만났던 친구에게 공개할 수 있어요.';
    end if;
    insert into app_private.meeting_intents as v(user_id,intensity,activity,scope,starts_at,ends_at,updated_at)
    values(uid,(body->>'intensity')::int,body->>'activity',body->>'scope',start_time,end_time,t)
    on conflict(user_id) do update set intensity=excluded.intensity,activity=excluded.activity,
      scope=excluded.scope,starts_at=excluded.starts_at,ends_at=excluded.ends_at,updated_at=excluded.updated_at;
    perform app_private.event(uid,'meeting_intent_set');
  else raise exception '지원하지 않는 요청이에요.';
  end if;
  select * into i from app_private.meeting_intents where user_id=uid;
  return jsonb_build_object('now',t,'intent',app_private.intent_card(i));
end $$;

create function public.friend_discovery(action text, body jsonb default '{}'::jsonb) returns jsonb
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
    or time_limit not in (0,30,60,90,120,180) or length(tag)>64 then raise exception '검색 조건을 확인해 주세요.'; end if;
  perform app_private.limit_action(uid,'recommendations',45);
  select gender into gender_value from public.profiles where user_id=uid;
  if aid is not null then
    perform app_private.require_experience(uid,'activities');
    if not exists(select 1 from app_private.activities a where a.id=aid and app_private.activity_visible(a))
      then raise exception '이 활동을 지금 확인할 수 없어요.'; end if;
  end if;

  with candidates as materialized (
    select p.*, app_private.minutes(uid,p.user_id) as route
    from public.profiles p
    where p.user_id<>uid and (not same_gender or (gender_value in ('여성','남성') and p.gender=gender_value))
      and (case when old_friends then app_private.met(uid,p.user_id)
        else app_private.receptive(p.user_id) and app_private.eligible(uid,p.user_id) end)
      and (tag is null or exists(select 1 from public.user_interests u where u.user_id=p.user_id and u.interest_id=tag))
      and (aid is null or exists(select 1 from app_private.activity_saves s
        where s.activity_id=aid and s.user_id=p.user_id and s.public_interest))
  ), ranked as materialized (
    select p.user_id,coalesce(i.intensity,0) as intensity,
      .43*(1-least(coalesce(p.route,180),180)::numeric/180)
      + .21*least(common.total,4)/4
      + .08*least(shared.total,2)/2
      + .08*(1-least(abs(app_private.age(uid)-app_private.age(p.user_id)),3)::numeric/3)
      + coalesce(.035*i.intensity
        + case when i.starts_at<=app_private.clock()+interval '2 hours' then .04 else 0 end
        + case when i.activity=desired then .035 else 0 end,0)
      - .08*least(exposure.total,10)/10 as score,
      jsonb_build_object('id',p.user_id,'nickname',p.nickname,'age',app_private.age(p.user_id),'photo',p.photo_path,
        'region',app_private.public_life_zone(p.region),'bio',p.bio,'verified',true,
        'minutes',case when p.route<=180 then ceil(p.route::numeric/30)*30 end,
        'interests',all_tags.labels,'commonInterests',common.labels,'commonActivities',shared.labels,
        'intent',app_private.intent_card(i)-'scope') as card
    from candidates p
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
  select jsonb_build_object('people',coalesce((select jsonb_agg(card order by score desc,user_id) from page),'[]'),
    'nextOffset',case when (select count(*) from ranked)>24 and page_offset<480 then page_offset+24 end,
    'checkingRoutes',not old_friends and not app_private.mock() and exists(
      select 1 from app_private.transit_pairs(uid) p where app_private.minutes(p.a_id,p.b_id) is null))
  into result;
  if page_offset=0 then
    perform app_private.event(uid,case when same_gender then 'same_gender_discovery_viewed' else 'friend_discovery_viewed' end);
  end if;
  return result;
end $$;

alter function app_private.change_meeting(uuid,text,jsonb) rename to change_meeting_v4;
create function app_private.change_meeting(uid uuid, action text, body jsonb) returns jsonb
language plpgsql set search_path='' as $$
begin
  if action='propose_meeting' and not app_private.can_discover(uid) then
    raise exception '새 약속은 E 모드에서 제안할 수 있어요.';
  end if;
  return app_private.change_meeting_v4(uid,action,body);
end $$;

revoke execute on all functions in schema app_private from public,anon,authenticated;
revoke execute on function public.meeting_intent(text,jsonb),public.friend_discovery(text,jsonb) from public,anon;
grant execute on function public.meeting_intent(text,jsonb),public.friend_discovery(text,jsonb) to authenticated;
