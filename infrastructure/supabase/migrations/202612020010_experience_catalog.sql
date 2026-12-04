-- V4 keeps personal inputs behind authenticated RPCs. The tables are never granted to clients.
create table app_private.deposit_consents (
  meeting_id uuid references public.meetings on delete cascade,
  user_id uuid references public.private_user_data on delete cascade,
  version int not null check (version > 0),
  accepted_at timestamptz not null default now(),
  primary key (meeting_id,user_id,version)
);
alter table app_private.deposit_consents enable row level security;

create function app_private.record_deposit_consent(uid uuid, mid uuid, schedule_version int, body jsonb)
returns void language plpgsql set search_path='' as $$
begin
  if (body->'consent') is distinct from 'true'::jsonb
    or (body->>'version')::int is distinct from schedule_version then
    raise exception '최신 약속 정보와 환불 조건을 확인한 뒤 다시 동의해 주세요.';
  end if;
  insert into app_private.deposit_consents(meeting_id,user_id,version)
    values(mid,uid,schedule_version) on conflict do nothing;
end $$;

alter function app_private.change_meeting(uuid,text,jsonb) rename to change_meeting_v3;
create function app_private.change_meeting(uid uuid, action text, body jsonb) returns jsonb
language plpgsql set search_path='' as $$
declare m public.meetings%rowtype;
begin
  if action in ('attend','pay') then
    select * into m from public.meetings where id=(body->>'meetingId')::uuid;
    if not app_private.member(uid,m.group_id) then raise exception '모임 구성원만 약속을 이용할 수 있어요.'; end if;
    if action='attend' then
      perform app_private.record_deposit_consent(uid,m.id,m.version,body);
    elsif (body->>'version')::int is distinct from m.version or not exists(
      select 1 from app_private.deposit_consents where meeting_id=m.id and user_id=uid and version=m.version
    ) then
      raise exception '최신 약속 정보와 환불 조건을 확인한 뒤 다시 동의해 주세요.';
    end if;
  end if;
  return app_private.change_meeting_v3(uid,action,body);
end $$;

create or replace function app_private.consent_and_pay(uid uuid, body jsonb) returns jsonb
language plpgsql set search_path='' as $$
declare m public.meetings%rowtype; deposit_status text;
begin
  select * into m from public.meetings where id=(body->>'meetingId')::uuid;
  if not app_private.member(uid,m.group_id) then raise exception '모임 구성원만 약속을 이용할 수 있어요.'; end if;
  perform app_private.record_deposit_consent(uid,m.id,m.version,body);
  select status into deposit_status from public.deposits where meeting_id=m.id and version=m.version and user_id=uid;
  if deposit_status in ('HELD','REFUNDED') then return jsonb_build_object('id',m.id,'status',deposit_status); end if;
  if m.starts_at <= (case when app_private.mock() then app_private.clock() else clock_timestamp() end)
    then raise exception '보증금을 예치할 수 있는 시간이 지났어요.'; end if;
  if deposit_status is null then perform app_private.meetings_action(uid,'attend',body); end if;
  return app_private.meetings_action(uid,'pay',body);
end $$;

-- Use the same fixed, broad life zone on every public profile surface.
create function app_private.public_life_zone(raw_region text) returns text
language sql immutable set search_path='' as $$
  select case
    when district in ('은평구','마포구','서대문구','종로구','중구','용산구') then '서울 서북 생활권'
    when district in ('강서구','양천구','구로구','금천구','영등포구','관악구','동작구') then '서울 서남 생활권'
    when district in ('성북구','강북구','도봉구','노원구','중랑구','동대문구','성동구','광진구') then '서울 동북 생활권'
    when district in ('서초구','강남구','송파구','강동구') then '서울 동남 생활권'
    else '그 외 생활권' end
  from (select regexp_replace(trim(raw_region),'^서울(특별시|시)? +','') as district) normalized
$$;
create or replace function app_private.profile_card(viewer uuid,target uuid) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object(
    'id',p.user_id,'nickname',p.nickname,'age',app_private.age(p.user_id),'gender',p.gender,'photo',p.photo_path,
    'bio',p.bio,'region',app_private.public_life_zone(p.region),'verified',true,
    'minutes',ceil(app_private.minutes(viewer,target)::numeric/30)*30,
    'interests',coalesce((select jsonb_agg(i.label order by i.label) from public.user_interests ui join public.interests i on i.id=ui.interest_id where ui.user_id=target),'[]'::jsonb),
    'commonInterests',coalesce((select jsonb_agg(i.label order by i.label) from public.user_interests ui
      join public.user_interests vi on vi.interest_id=ui.interest_id and vi.user_id=viewer
      join public.interests i on i.id=ui.interest_id where ui.user_id=target),'[]'::jsonb))
  from public.profiles p where p.user_id=target and app_private.eligible(viewer,target)
$$;
revoke select on public.profiles from anon,authenticated;
grant select(user_id,photo_path) on public.profiles to authenticated;

create or replace function app_private.discovery_page(uid uuid, page_offset int, tag text) returns jsonb
language sql stable set search_path='' as $$
  with people as (
    select coalesce(jsonb_agg(person-'gender' order by position),'[]'::jsonb) as members
    from jsonb_array_elements(app_private.recommendations(uid,page_offset,tag)) with ordinality p(person,position)
  )
  select jsonb_build_object('people',members,
    'nextOffset',case when jsonb_array_length(members)=24 and page_offset<480 then page_offset+24 end,
    'checkingRoutes',not app_private.mock() and exists(select 1 from app_private.transit_pairs(uid) p
      where (tag is null or exists(select 1 from public.user_interests i where i.user_id=p.b_id and i.interest_id=tag))
        and app_private.minutes(p.a_id,p.b_id) is null))
  from people
$$;

create table app_private.experience_flags (
  name text primary key,
  enabled boolean not null default false
);
insert into app_private.experience_flags(name) values
  ('activities'),('activity_matching'),('availability'),('group_memories'),('group_quests'),('meeting_followups'),('group_planner');
create function app_private.experience_enabled(flag text) returns boolean
language sql stable set search_path='' as $$
  select coalesce((select enabled from app_private.experience_flags where name=flag),false) or app_private.mock()
$$;

create table app_private.content_sources (
  id text primary key,
  title text not null check (length(title) between 1 and 120),
  license text not null check (length(license) between 1 and 300),
  official_host text,
  enabled boolean not null default false,
  fixture boolean not null default false,
  check (official_host is null or official_host ~ '^[a-z0-9]+([.-][a-z0-9]+)+$')
);
insert into app_private.content_sources(id,title,license,enabled,fixture) values
  ('editorial','동네친구 에디터','동네친구 자체 작성',true,false),
  ('local-fixture','동네친구 개발 콘텐츠','테스트용 생성 데이터',true,true);

create table app_private.activities (
  id uuid primary key default gen_random_uuid(),
  source_id text not null references app_private.content_sources,
  external_id text not null check (length(external_id) between 1 and 160),
  kind text not null check (kind in ('EVENT','ACTIVITY_RECIPE')),
  status text not null default 'DRAFT' check (status in ('DRAFT','INGESTED','NEEDS_REVIEW','VERIFIED','PUBLISHED','EXPIRED','CANCELLED','ARCHIVED')),
  title text not null check (length(title) between 1 and 80),
  summary text not null check (length(summary) between 1 and 420),
  category text not null check (category in ('outdoor','market','photo','culture','indoor','food')),
  region text not null check (length(region) between 1 and 50),
  place text not null check (length(place) between 1 and 80),
  address text check (length(address) between 1 and 160),
  public_point extensions.geography(Point,4326),
  starts_at timestamptz,
  ends_at timestamptz,
  hours text check (length(hours) between 1 and 100),
  booking_url text check (booking_url ~ '^https://[a-zA-Z0-9.-]+(/|$)' and length(booking_url)<=500),
  source_url text check (source_url ~ '^https://[a-zA-Z0-9.-]+(/|$)' and length(source_url)<=500),
  reservation boolean not null default false,
  cost_min int not null check (cost_min between 0 and 1000000),
  cost_max int not null check (cost_max between cost_min and 1000000),
  duration_min int not null check (duration_min between 10 and 720),
  minimum_people int not null default 3 check (minimum_people between 3 and 6),
  maximum_people int not null default 6 check (maximum_people between minimum_people and 6),
  season text not null default '연중' check (length(season) between 1 and 40),
  indoors boolean not null default false,
  steps text[] not null default '{}' check (cardinality(steps)<=8),
  supplies text[] not null default '{}' check (cardinality(supplies)<=8),
  roles text[] not null default '{}' check (cardinality(roles)<=8),
  alternative text check (length(alternative) between 1 and 220),
  first_meeting_tip text check (length(first_meeting_tip) between 1 and 220),
  safety text check (length(safety) between 1 and 220),
  image_key text check (image_key in ('cafe','river','market','film')),
  featured boolean not null default false,
  verified_at timestamptz,
  published_at timestamptz,
  updated_at timestamptz not null default now(),
  unique(source_id,external_id),
  check (starts_at is null or (isfinite(starts_at) and isfinite(ends_at) and ends_at>starts_at)),
  check ((public_point is null)=(address is null)),
  check (status not in ('VERIFIED','PUBLISHED') or (
    verified_at is not null and (
      (kind='EVENT' and starts_at is not null and ends_at is not null and source_url is not null and hours is not null and address is not null)
      or (kind='ACTIVITY_RECIPE' and cardinality(steps)>0 and alternative is not null and first_meeting_tip is not null and safety is not null)
    )
  ))
);
create index activities_live on app_private.activities(featured desc,published_at desc,id) where status='PUBLISHED';
create index activities_due on app_private.activities(ends_at,id) where status='PUBLISHED' and kind='EVENT';

create table app_private.activity_saves (
  user_id uuid references public.private_user_data on delete cascade,
  activity_id uuid references app_private.activities on delete cascade,
  public_interest boolean not null default false,
  created_at timestamptz not null default now(),
  primary key(user_id,activity_id)
);
create index activity_opt_ins on app_private.activity_saves(activity_id,user_id) where public_interest;

create table app_private.group_activities (
  group_id uuid references public.groups on delete cascade,
  activity_id uuid references app_private.activities on delete restrict,
  shared_by uuid references public.profiles on delete set null,
  title text not null,
  shared_at timestamptz not null,
  primary key(group_id,activity_id)
);
create table app_private.meeting_activities (
  meeting_id uuid primary key references public.meetings on delete cascade,
  version int not null default 1,
  activity_id uuid references app_private.activities on delete restrict,
  title text not null,
  place text not null,
  address text not null,
  public_point extensions.geography(Point,4326) not null
);
alter table public.messages add column activity_id uuid references app_private.activities on delete restrict;
create or replace function app_private.messages_for(uid uuid,gid uuid,before_at timestamptz,before_id uuid) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'author',x.author,'name',p.nickname,'text',x.body,
    'activityId',x.activity_id,'replyId',reply.id,'replyText',reply.body,'kind',x.kind,'createdAt',x.created_at) order by x.created_at,x.id),'[]'::jsonb)
  from (select * from public.messages where group_id=gid and not app_private.pair_blocked(uid,author)
    and (before_at is null or (created_at,id)<(before_at,before_id)) order by created_at desc,id desc limit 60) x
  left join public.profiles p on p.user_id=x.author
  left join public.messages reply on reply.id=x.reply_id and not app_private.pair_blocked(uid,reply.author)
  where public.can_read_group_chat(gid)
$$;

create function app_private.activity_visible(activity app_private.activities) returns boolean
language sql stable set search_path='' as $$
  select activity.status='PUBLISHED' and (activity.kind='ACTIVITY_RECIPE' or activity.ends_at>app_private.clock())
    and exists(select 1 from app_private.content_sources s where s.id=activity.source_id and s.enabled and (not s.fixture or app_private.mock()))
$$;
create function app_private.activity_card(a app_private.activities, uid uuid) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('id',a.id,'kind',a.kind,'title',a.title,'summary',a.summary,'category',a.category,
    'region',a.region,'place',a.place,'address',a.address,'startsAt',a.starts_at,'endsAt',a.ends_at,'hours',a.hours,
    'bookingUrl',a.booking_url,'sourceUrl',a.source_url,'source',(select title from app_private.content_sources where id=a.source_id),
    'fixture',(select fixture from app_private.content_sources where id=a.source_id),'verifiedAt',a.verified_at,
    'reservation',a.reservation,'costMin',a.cost_min,'costMax',a.cost_max,'duration',a.duration_min,
    'minPeople',a.minimum_people,'maxPeople',a.maximum_people,'season',a.season,'indoors',a.indoors,'steps',a.steps,
    'supplies',a.supplies,'roles',a.roles,'alternative',a.alternative,'firstMeetingTip',a.first_meeting_tip,'safety',a.safety,
    'image',a.image_key,'featured',a.featured,'saved',exists(select 1 from app_private.activity_saves where user_id=uid and activity_id=a.id),
    'publicInterest',exists(select 1 from app_private.activity_saves where user_id=uid and activity_id=a.id and public_interest),
    'status',a.status,'hasPublicPlace',a.public_point is not null)
$$;

create function app_private.require_experience(uid uuid, flag text) returns void
language plpgsql stable set search_path='' as $$
begin
  if uid is null or not app_private.active(uid) then raise exception '가입 및 인증을 완료해 주세요.'; end if;
  if not app_private.experience_enabled(flag) then raise exception '아직 이 기능을 이용할 수 없어요.'; end if;
end $$;

create function app_private.activity_candidates(uid uuid, aid uuid, page_offset int) returns jsonb
language sql stable set search_path='' as $$
  select coalesce(jsonb_agg(p.card order by p.position),'[]'::jsonb)
  from (
    select app_private.profile_card(uid,s.user_id)-'gender' as card,
      row_number() over (order by app_private.minutes(uid,s.user_id),s.user_id) as position
    from app_private.activity_saves s
    where s.activity_id=aid and s.public_interest and app_private.receptive(s.user_id)
      and app_private.eligible(uid,s.user_id)
    order by position limit 24 offset page_offset
  ) p
$$;

create function public.experience_catalog(action text, body jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); aid uuid; page_offset int; section text; a app_private.activities;
begin
  if action='flags' then
    if uid is null or not app_private.active(uid) then raise exception '가입 및 인증을 완료해 주세요.'; end if;
    return (select jsonb_object_agg(name,app_private.experience_enabled(name)) from app_private.experience_flags);
  end if;
  perform app_private.require_experience(uid,'activities');
  perform app_private.limit_action(uid,'catalog_'||case when action='candidates' then 'matching' else 'read' end,45);
  if action='feed' then
    page_offset:=coalesce((body->>'offset')::int,0);
    section:=coalesce(body->>'section','all');
    if page_offset not between 0 and 240 or section not in ('all','event','recipe','saved','indoor','budget','first','nearby','ending') then
      raise exception '놀거리 검색 범위를 확인해 주세요.';
    end if;
    return (select coalesce(jsonb_agg(app_private.activity_card(r.activity,uid) order by r.score desc,r.id),'[]'::jsonb) from (
      select item as activity,item.id,
        (case when item.featured then 12 else 0 end)
        + (case when item.ends_at between app_private.clock() and app_private.clock()+interval '3 days' then 9 else 0 end)
        + greatest(0,10-extract(epoch from app_private.clock()-item.published_at)/86400)
        + (case when exists(select 1 from public.user_interests i where i.user_id=uid and i.interest_id=any(case item.category
          when 'outdoor' then array['walk','run'] when 'culture' then array['show','book']
          when 'food' then array['coffee','eat'] when 'indoor' then array['book','game'] else array[item.category] end)) then 4 else 0 end) as score
      from app_private.activities item
      where app_private.activity_visible(item) and case section
        when 'event' then item.kind='EVENT' when 'recipe' then item.kind='ACTIVITY_RECIPE'
        when 'saved' then exists(select 1 from app_private.activity_saves where user_id=uid and activity_id=item.id)
        when 'indoor' then item.indoors when 'budget' then item.cost_max<=20000
        when 'first' then item.first_meeting_tip is not null
        when 'nearby' then app_private.public_life_zone(item.region)=(select app_private.public_life_zone(region) from public.profiles where user_id=uid)
        when 'ending' then item.kind='EVENT' and item.ends_at<app_private.clock()+interval '7 days'
        else true end
      order by score desc,item.id limit 12 offset page_offset
    ) r);
  end if;
  aid:=(body->>'id')::uuid;
  select * into a from app_private.activities where id=aid and app_private.activity_visible(activities);
  if action='detail' then
    if a.id is null then return null; end if;
    return app_private.activity_card(a,uid);
  elsif action='candidates' then
    perform app_private.require_experience(uid,'activity_matching');
    if not app_private.can_discover(uid) then raise exception 'E 모드에서 친구를 찾을 수 있어요.'; end if;
    if a.id is null then raise exception '지금 추천할 수 없는 활동이에요.'; end if;
    perform app_private.limit_action(uid,'recommendations',45);
    page_offset:=coalesce((body->>'offset')::int,0);
    if page_offset not between 0 and 240 then raise exception '검색 범위를 확인해 주세요.'; end if;
    return app_private.activity_candidates(uid,aid,page_offset);
  end if;
  raise exception '지원하지 않는 놀거리 조회입니다.';
end $$;

create function public.experience_catalog_write(action text, body jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); aid uuid:=(body->>'id')::uuid; a app_private.activities;
  gid uuid:=(body->>'groupId')::uuid; result jsonb; consent boolean;
begin
  perform app_private.require_experience(uid,'activities');
  if length(body::text)>4000 or action not in ('save','unsave','interest','view','create_group','share','propose','report') then
    raise exception '놀거리 요청을 확인해 주세요.';
  end if;
  perform app_private.limit_action(uid,'catalog_write',45);

  if action='unsave' then
    perform pg_advisory_xact_lock_shared(21437,1);
    delete from app_private.activity_saves where user_id=uid and activity_id=aid;
    return jsonb_build_object('ok',true);
  end if;
  if action in ('interest','create_group') then
    perform app_private.require_experience(uid,'activity_matching');
    -- Keep new matching operations consistent with block, account and mode changes.
    if action='create_group' then perform app_private.lock_state();
    else perform pg_advisory_xact_lock_shared(21437,1); end if;
    perform app_private.require_experience(uid,'activity_matching');
  end if;
  if action in ('share','propose') then
    perform pg_advisory_xact_lock_shared(21437,1);
    if gid is null then raise exception '활동을 함께할 그룹을 골라 주세요.'; end if;
    perform pg_advisory_xact_lock(hashtextextended(gid::text,21437));
  end if;
  select * into a from app_private.activities where id=aid and app_private.activity_visible(activities) for share;
  if action='interest' and (body->'enabled')='false'::jsonb then
    update app_private.activity_saves set public_interest=false where user_id=uid and activity_id=aid;
    return jsonb_build_object('ok',true);
  end if;
  if a.id is null then raise exception '지금 이용할 수 없는 활동이에요.'; end if;
  if action='save' then
    insert into app_private.activity_saves(user_id,activity_id) values(uid,aid) on conflict do nothing;
    if found then perform app_private.event(uid,'activity_bookmarked',aid); end if;
  elsif action='interest' then
    if jsonb_typeof(body->'enabled') is distinct from 'boolean' or not app_private.receptive(uid)
      then raise exception 'I 모드에서 초대 수신을 켠 뒤 관심을 표시해 주세요.'; end if;
    update app_private.activity_saves set public_interest=true where user_id=uid and activity_id=aid and not public_interest;
    if found then perform app_private.event(uid,'activity_interest_enabled',aid);
    elsif not exists(select 1 from app_private.activity_saves where user_id=uid and activity_id=aid)
      then raise exception '활동을 저장한 뒤 관심을 표시해 주세요.'; end if;
  elsif action='view' then
    perform app_private.event(uid,'activity_viewed',aid);
  elsif action='create_group' then
    if not app_private.can_discover(uid) or jsonb_typeof(body->'invitees') is distinct from 'array'
      or jsonb_array_length(body->'invitees') not between 2 and 5 then raise exception '초대할 친구를 2~5명 골라 주세요.'; end if;
    if exists (select 1 from jsonb_array_elements_text(body->'invitees') i(target)
      where not exists(select 1 from app_private.activity_saves s where s.user_id=i.target::uuid and s.activity_id=aid and s.public_interest))
      then raise exception '활동 초대를 받고 싶은 친구만 선택해 주세요.'; end if;
    result:=public.app_command('create_group',body);
    gid:=(result->>'id')::uuid;
    insert into app_private.group_activities values(gid,aid,uid,a.title,app_private.clock());
    insert into public.messages(group_id,author,body,kind,activity_id,created_at)
      values(gid,uid,a.title,'TEXT',aid,app_private.clock());
    perform app_private.event(uid,'activity_group_created',gid);
    return result;
  elsif action in ('share','propose') then
    if not app_private.active(uid) or not app_private.member(uid,gid) or not app_private.open_group(gid) then
      raise exception '활성 그룹 구성원만 활동을 공유할 수 있어요.';
    end if;
    if action='share' then
      insert into app_private.group_activities values(gid,aid,uid,a.title,app_private.clock()) on conflict do nothing;
      if found then
        insert into public.messages(group_id,author,body,kind,activity_id,created_at)
          values(gid,uid,a.title,'TEXT',aid,app_private.clock());
        perform app_private.event(uid,'activity_shared_to_group',gid);
      end if;
    else
      if a.public_point is null then raise exception '공개 장소가 지정된 활동을 골라 주세요.'; end if;
      if a.kind='EVENT' and exists (select 1 from jsonb_array_elements_text(body->'candidates') v
        where v::timestamptz not between a.starts_at and a.ends_at) then
        raise exception '행사 운영 기간 안에서 시간을 골라 주세요.';
      end if;
      result:=public.app_command('propose_meeting',jsonb_build_object('groupId',gid,'title',left(a.title,60),
        'place',a.place,'address',a.address,'lat',extensions.st_y(a.public_point::extensions.geometry),
        'lon',extensions.st_x(a.public_point::extensions.geometry),'candidates',body->'candidates'));
      insert into app_private.meeting_activities(meeting_id,activity_id,title,place,address,public_point)
        values((result->>'id')::uuid,aid,a.title,a.place,a.address,a.public_point);
      return result;
    end if;
  else
    insert into app_private.content_reports(activity_id,reporter,reason) values(aid,uid,trim(body->>'reason'))
      on conflict(activity_id,reporter) do nothing;
  end if;
  return jsonb_build_object('ok',true);
end $$;

create table app_private.content_reports (
  activity_id uuid references app_private.activities on delete cascade,
  reporter uuid references public.private_user_data on delete cascade,
  reason text not null check (length(reason) between 1 and 300),
  created_at timestamptz not null default now(),
  handled_at timestamptz,
  primary key(activity_id,reporter)
);

alter table app_private.experience_flags enable row level security;
alter table app_private.content_sources enable row level security;
alter table app_private.activities enable row level security;
alter table app_private.activity_saves enable row level security;
alter table app_private.group_activities enable row level security;
alter table app_private.meeting_activities enable row level security;
alter table app_private.content_reports enable row level security;
revoke execute on all functions in schema app_private from public,anon,authenticated;
revoke execute on function public.experience_catalog(text,jsonb),public.experience_catalog_write(text,jsonb) from public,anon;
grant execute on function public.experience_catalog(text,jsonb),public.experience_catalog_write(text,jsonb) to authenticated;
