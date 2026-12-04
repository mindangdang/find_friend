create function app_private.meeting_intent_mode_change() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  delete from app_private.meeting_intents where user_id=new.user_id and scope='new';
  update app_private.meeting_intents set scope='met' where user_id=new.user_id and scope='all';
  return new;
end $$;
revoke execute on function app_private.meeting_intent_mode_change() from public,anon,authenticated;
create trigger meeting_intent_mode_change after update of social_mode on public.private_user_data
  for each row when (old.social_mode is distinct from new.social_mode and new.social_mode='E')
  execute function app_private.meeting_intent_mode_change();

create index discovery_exposure_viewer_day on app_private.discovery_exposure(viewer,day);

create or replace function app_private.minutes(a uuid,b uuid) returns integer
language sql stable set search_path='' as $$
  select greatest(ab.minutes,ba.minutes)
  from public.user_locations al join public.user_locations bl on bl.user_id=b
  join public.transit_time_cache ab on (ab.from_id,ab.to_id,ab.from_revision,ab.to_revision)=(a,b,al.revision,bl.revision)
  join public.transit_time_cache ba on (ba.from_id,ba.to_id,ba.from_revision,ba.to_revision)=(b,a,bl.revision,al.revision)
  where al.user_id=a and extensions.st_dwithin(al.point,bl.point,(select prefilter_m from public.app_config))
    and ab.route_status='OK' and ba.route_status='OK'
    and least(ab.expires_at,ba.expires_at)>app_private.clock()
    and ab.provider=case when app_private.mock() then 'mock' else 'kakao' end and ba.provider=ab.provider
    and (app_private.mock() or (app_private.transit_consented(a) and app_private.transit_consented(b)))
$$;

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
    or time_limit not in (0,30,60,90,120,180) or length(tag)>64 then raise exception '검색 조건을 확인해 주세요.'; end if;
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
    where p.user_id<>uid and (not same_gender or (gender_value in ('여성','남성') and p.gender=gender_value))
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
  select jsonb_build_object('now',app_private.clock(),'people',coalesce((select jsonb_agg(card order by score desc,user_id) from page),'[]'),
    'nextOffset',case when (select count(*) from ranked)>24 and page_offset<480 then page_offset+24 end,
    'checkingRoutes',not old_friends and not app_private.mock() and exists(
      select 1 from app_private.transit_pairs(uid) p where app_private.route_pair_state(p.a_id,p.b_id)='checking'))
  into result;
  if page_offset=0 then
    perform app_private.event(uid,case when same_gender then 'same_gender_discovery_viewed' else 'friend_discovery_viewed' end);
  end if;
  return result;
end $$;

create table public.discovery_revisions (
  viewer uuid primary key references public.profiles on delete cascade,
  revision bigint not null default 1
);
alter table public.discovery_revisions enable row level security;
revoke all on public.discovery_revisions from anon,authenticated;
grant select on public.discovery_revisions to authenticated;
create policy discovery_revision_owner on public.discovery_revisions for select to authenticated using(viewer=(select auth.uid()));
alter publication supabase_realtime add table public.discovery_revisions;
create index discovery_exposure_recipient on app_private.discovery_exposure(candidate,day,viewer);

create function app_private.notify_intent_revision() returns trigger
language plpgsql security definer set search_path='' as $$
declare target uuid:=case when tg_op='DELETE' then old.user_id else new.user_id end;
begin
  insert into public.discovery_revisions as r(viewer)
  select distinct e.viewer from app_private.discovery_exposure e
  where e.candidate=target and e.day >= (app_private.clock() at time zone 'Asia/Seoul')::date-1
  order by e.viewer
  on conflict(viewer) do update set revision=r.revision+1;
  return null;
end $$;
revoke execute on function app_private.notify_intent_revision() from public,anon,authenticated;
create trigger meeting_intent_discovery_revision after insert or update or delete on app_private.meeting_intents
  for each row execute function app_private.notify_intent_revision();

create or replace function public.meeting_intent(action text, body jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); t timestamptz:=app_private.clock(); start_time timestamptz;
  end_time timestamptz; boundary timestamp:=t at time zone 'Asia/Seoul'; i app_private.meeting_intents;
begin
  if uid is null or not app_private.active(uid) then raise exception '가입 및 인증을 완료해 주세요.'; end if;
  if length(body::text)>1000 then raise exception '입력 항목을 확인해 주세요.'; end if;
  if action in ('set','clear') then perform pg_advisory_xact_lock_shared(21437,1); end if;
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
