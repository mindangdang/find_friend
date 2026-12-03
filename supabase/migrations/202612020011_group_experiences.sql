create table app_private.availability_windows (
  user_id uuid references public.private_user_data on delete cascade,
  scope text not null check (scope='friends' or scope ~ '^[0-9a-f-]{36}$'),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  budget int check (budget between 0 and 1000000),
  primary key(user_id,scope),
  check (isfinite(starts_at) and isfinite(ends_at) and ends_at between starts_at+interval '30 minutes' and starts_at+interval '48 hours')
);
create index availability_active on app_private.availability_windows(scope,ends_at,starts_at,user_id);
create table app_private.group_memories (
  meeting_id uuid primary key references public.meetings on delete cascade,
  owner_id uuid references public.profiles on delete set null,
  note text not null check (length(note) between 1 and 300),
  revisit boolean not null,
  updated_at timestamptz not null default now()
);
create table app_private.meeting_followups (
  meeting_id uuid references public.meetings on delete cascade,
  user_id uuid references public.private_user_data on delete cascade,
  answer text not null check(answer in ('again','later','enough')),
  submitted_at timestamptz not null default now(),
  primary key(meeting_id,user_id)
);
create table app_private.quest_templates (
  id text primary key,
  title text not null,
  description text not null,
  activity_id uuid not null references app_private.activities on delete restrict
);
create table app_private.group_quests (
  group_id uuid references public.groups on delete cascade,
  quest text references app_private.quest_templates,
  season date not null,
  chosen_at timestamptz not null,
  completed_at timestamptz,
  primary key(group_id,quest,season)
);
create table app_private.group_plan_roles (
  group_id uuid references public.groups on delete cascade,
  activity_id uuid references app_private.activities on delete cascade,
  role text not null check(length(role) between 1 and 80),
  assignee uuid not null references public.profiles on delete cascade,
  primary key(group_id,activity_id,role)
);
create table app_private.experience_preferences (
  user_id uuid primary key references public.private_user_data on delete cascade,
  groups boolean not null default true,
  meetings boolean not null default true,
  saved_events boolean not null default false,
  trends boolean not null default false,
  quests boolean not null default false,
  followups boolean not null default false,
  quiet_from int check(quiet_from between 0 and 23),
  quiet_until int check(quiet_until between 0 and 23),
  timezone text not null default 'Asia/Seoul' check(timezone='Asia/Seoul'),
  check ((quiet_from is null)=(quiet_until is null) and quiet_from is distinct from quiet_until or quiet_from is null and quiet_until is null)
);
create table app_private.experience_notices (
  user_id uuid references public.private_user_data on delete cascade,
  kind text not null,
  entity uuid not null,
  delivered_at timestamptz not null default now(),
  primary key(user_id,kind,entity)
);

create function app_private.attended_verified(uid uuid, mid uuid) returns boolean
language sql stable set search_path='' as $$
  select exists(select 1 from public.meetings m join public.meeting_checkins c
    on (c.meeting_id,c.version)=(m.id,m.version) and c.user_id=uid and c.status='CHECKED_IN'
    where m.id=mid and m.verified_at is not null and app_private.member(uid,m.group_id))
$$;

-- Suggested windows are aggregates computed from explicitly shared, current member inputs.
create function app_private.group_windows(gid uuid) returns jsonb
language sql stable set search_path='' as $$
  with windows as materialized (
    select greatest(w.starts_at,app_private.clock()) as starts_at,w.ends_at,w.budget
    from app_private.availability_windows w join public.group_members g
      on (g.group_id,g.user_id)=(gid,w.user_id) and g.left_at is null
    where app_private.experience_enabled('availability') and w.scope=gid::text and w.ends_at>app_private.clock()+interval '30 min' and app_private.active(w.user_id)
  ), slots as (
    select w.starts_at,min(other.ends_at) as ends_at,min(other.budget) as budget
    from (select distinct starts_at from windows) w join windows other on
      other.starts_at<=w.starts_at and other.ends_at>=w.starts_at+interval '30 min'
    group by w.starts_at having count(*)>=3
    order by w.starts_at limit 5
  )
  select coalesce(jsonb_agg(jsonb_build_object('startsAt',starts_at,'endsAt',ends_at,'budget',budget) order by starts_at),'[]'::jsonb)
  from slots
$$;

create function app_private.group_experience(uid uuid,gid uuid) returns jsonb
language sql stable set search_path='' as $$
  with verified as materialized (
    select m.* from public.meetings m where m.group_id=gid and m.verified_at is not null
  ), totals as (
    select count(*) as meetings,count(distinct a.public_point::extensions.geometry) as places,
      count(distinct a.activity_id) as activities
    from verified m left join app_private.meeting_activities a on (a.meeting_id,a.version)=(m.id,m.version)
  )
  select jsonb_build_object('name',g.name,'createdAt',g.created_at,'meetings',t.meetings,'places',t.places,'activities',t.activities,
    'finishedQuests',(select count(*) from app_private.group_quests q where q.group_id=gid and q.completed_at is not null),
    'milestones',(select coalesce(jsonb_agg(label order by step),'[]'::jsonb) from (values
      (1,'첫 번째 만남',t.meetings>=1),(2,'두 번째 만남',t.meetings>=2),(3,'다섯 번째 만남',t.meetings>=5),
      (4,'열 번째 만남',t.meetings>=10),(5,'함께한 지 30일',g.activated_at<=app_private.clock()-interval '30 days'),
      (6,'함께한 지 100일',g.activated_at<=app_private.clock()-interval '100 days')) x(step,label,reached) where reached),
    'nextMeeting',(select jsonb_build_object('id',m.id,'title',m.title,'startsAt',m.starts_at) from public.meetings m
      where m.group_id=gid and m.starts_at>=app_private.clock() and m.status in ('FUNDING','CONFIRMED') order by m.starts_at limit 1),
    'shared',(select coalesce(jsonb_agg(jsonb_build_object('id',s.activity_id,'title',s.title,'available',app_private.activity_visible(a))
      order by s.shared_at desc),'[]'::jsonb) from
      (select * from app_private.group_activities where group_id=gid and not app_private.pair_blocked(uid,shared_by) order by shared_at desc limit 12) s
      join app_private.activities a on a.id=s.activity_id),
    'memoryMeetings',case when app_private.experience_enabled('group_memories') then
      (select coalesce(jsonb_agg(jsonb_build_object('id',m.id,'title',m.title,'startsAt',m.starts_at,
        'place',a.place,'activity',a.title,'lat',extensions.st_y(a.public_point::extensions.geometry),
        'lon',extensions.st_x(a.public_point::extensions.geometry),'note',r.note,'revisit',r.revisit,
        'canWrite',app_private.attended_verified(uid,m.id) and (r.owner_id=uid or r.owner_id is null and raw.meeting_id is null))
        order by m.starts_at desc),'[]'::jsonb)
      from (select * from verified order by starts_at desc limit 50) m
      left join app_private.meeting_activities a on (a.meeting_id,a.version)=(m.id,m.version)
      left join app_private.group_memories raw on raw.meeting_id=m.id
      left join app_private.group_memories r on r.meeting_id=m.id and not app_private.pair_blocked(uid,r.owner_id))
      else '[]'::jsonb end)
  from public.groups g cross join totals t where g.id=gid
$$;

create function public.group_experience_read(action text, body jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); gid uuid:=(body->>'groupId')::uuid; mid uuid:=(body->>'meetingId')::uuid;
  aid uuid:=(body->>'activityId')::uuid; scope_key text; window_row app_private.availability_windows; season_month date;
begin
  if uid is null or not app_private.active(uid) then raise exception '가입 및 인증을 완료해 주세요.'; end if;
  perform app_private.limit_action(uid,'group_experience_read',90);
  if action='preferences' then
    return coalesce((select to_jsonb(p)-'user_id' from app_private.experience_preferences p where user_id=uid),
      jsonb_build_object('groups',true,'meetings',true,'saved_events',false,'trends',false,'quests',false,'followups',false,'quiet_from',null,'quiet_until',null));
  end if;
  if action='followup' then
    perform app_private.require_experience(uid,'meeting_followups');
    return jsonb_build_object('eligible',app_private.attended_verified(uid,mid),
      'submitted',exists(select 1 from app_private.meeting_followups where meeting_id=mid and user_id=uid));
  end if;
  if action='available_friends' then
    perform app_private.require_experience(uid,'availability');
    if not app_private.can_discover(uid) then raise exception 'E 모드에서 친구를 찾을 수 있어요.'; end if;
    perform app_private.limit_action(uid,'recommendations',45);
    return (select coalesce(jsonb_agg(card order by begins,user_id),'[]'::jsonb) from (
      select app_private.profile_card(uid,w.user_id)-'gender' as card,w.user_id,w.starts_at as begins
      from app_private.availability_windows w where scope='friends' and w.ends_at>app_private.clock()
        and w.starts_at<app_private.clock()+interval '72 hours' and app_private.receptive(w.user_id) and app_private.eligible(uid,w.user_id)
      order by begins,w.user_id limit 24
    ) matches);
  end if;
  if gid is not null and not app_private.member(uid,gid) then raise exception '현재 그룹 구성원만 이용할 수 있어요.'; end if;
  if action='availability' then
    perform app_private.require_experience(uid,'availability');
    scope_key:=coalesce(gid::text,'friends');
    select * into window_row from app_private.availability_windows where user_id=uid and scope=scope_key and ends_at>app_private.clock();
    return jsonb_build_object('now',app_private.clock(),'startsAt',window_row.starts_at,'endsAt',window_row.ends_at,'budget',window_row.budget);
  end if;
  if gid is null then raise exception '그룹을 먼저 골라 주세요.'; end if;
  if action='overview' then
    perform app_private.require_experience(uid,'activities');
    return app_private.group_experience(uid,gid);
  elsif action='suggestion' then
    perform app_private.require_experience(uid,'meeting_followups');
    -- All verified groups receive an editorial suggestion. Membership and the suggestion never reveal a response.
    return (select app_private.activity_card(a,uid) from app_private.activities a
      where app_private.experience_enabled('activities') and app_private.activity_visible(a)
        and exists(select 1 from public.meetings m where m.group_id=gid and m.verified_at is not null)
      order by exists(select 1 from app_private.meeting_activities ma join public.meetings m on (m.id,m.version)=(ma.meeting_id,ma.version)
        where m.group_id=gid and ma.activity_id=a.id and m.verified_at is not null),
        a.featured desc, a.published_at desc,a.id limit 1);
  elsif action='quests' then
    perform app_private.require_experience(uid,'group_quests');
    season_month:=date_trunc('month',app_private.clock() at time zone 'Asia/Seoul')::date;
    return (select coalesce(jsonb_agg(jsonb_build_object('id',t.id,'title',t.title,'description',t.description,
      'activityId',t.activity_id,'startedAt',q.chosen_at,'completedAt',q.completed_at) order by t.id),'[]'::jsonb)
      from app_private.quest_templates t join app_private.activities a on a.id=t.activity_id
      left join app_private.group_quests q on (q.group_id,q.quest,q.season)=(gid,t.id,season_month)
      where app_private.activity_visible(a));
  elsif action='planner' then
    perform app_private.require_experience(uid,'group_planner');
    return jsonb_build_object('windows',app_private.group_windows(gid),'activities',coalesce((
      select jsonb_agg(app_private.activity_card(a,uid) order by a.cost_max,a.id)
      from (select * from app_private.activities where app_private.activity_visible(activities)
        and (aid is null or id=aid)
        and (aid is not null or cost_max<=coalesce((app_private.group_windows(gid)#>>'{0,budget}')::int,1000000))
        order by cost_max,id limit 4) a),'[]'::jsonb),
      'roles',coalesce((select jsonb_agg(jsonb_build_object('role',r.role,'name',p.nickname,'mine',r.assignee=uid) order by r.role)
        from app_private.group_plan_roles r join public.profiles p on p.user_id=r.assignee
        where r.group_id=gid and r.activity_id=aid and app_private.member(r.assignee,gid) and not app_private.pair_blocked(uid,r.assignee)),'[]'::jsonb));
  end if;
  raise exception '지원하지 않는 그룹 조회입니다.';
end $$;

create function public.group_experience_write(action text, body jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); gid uuid:=(body->>'groupId')::uuid; mid uuid:=(body->>'meetingId')::uuid;
  aid uuid:=(body->>'activityId')::uuid; t timestamptz:=app_private.clock(); start_time timestamptz; end_time timestamptz;
  choice text; season_month date; scope_key text;
begin
  if uid is null or not app_private.active(uid) then raise exception '가입 및 인증을 완료해 주세요.'; end if;
  if length(body::text)>3500 then raise exception '요청이 너무 길어요.'; end if;
  perform app_private.limit_action(uid,'group_experience_write',55);
  perform pg_advisory_xact_lock_shared(21437,1);
  if mid is not null then select group_id into gid from public.meetings where id=mid; end if;
  if gid is not null then
    perform pg_advisory_xact_lock(hashtextextended(gid::text,21437));
    if not app_private.member(uid,gid) then raise exception '현재 그룹 구성원만 이용할 수 있어요.'; end if;
  end if;

  case action
    when 'availability_set','availability_clear' then
      perform app_private.require_experience(uid,'availability');
      scope_key:=coalesce(gid::text,'friends');
      if action='availability_clear' then
        delete from app_private.availability_windows where user_id=uid and scope=scope_key;
      else
        start_time:=(body->>'startsAt')::timestamptz; end_time:=(body->>'endsAt')::timestamptz;
        if start_time is null or end_time is null or not isfinite(start_time) or not isfinite(end_time)
          or start_time<t-interval '2 minutes' or end_time>t+interval '14 days'
          or end_time<greatest(start_time,t)+interval '30 minutes' or end_time>start_time+interval '48 hours' then
          raise exception '오늘부터 14일 이내에 30분~48시간의 가능 시간을 골라 주세요.';
        end if;
        if gid is null and not app_private.receptive(uid) then
          raise exception '새 친구에게 알리려면 I 모드에서 초대 수신을 켜 주세요.';
        end if;
        insert into app_private.availability_windows values(uid,scope_key,greatest(start_time,t),end_time,(body->>'budget')::int)
          on conflict(user_id,scope) do update set starts_at=excluded.starts_at,ends_at=excluded.ends_at,budget=excluded.budget;
        perform app_private.event(uid,'availability_enabled');
      end if;
    when 'followup' then
      perform app_private.require_experience(uid,'meeting_followups');
      if not app_private.attended_verified(uid,mid) or coalesce(body->>'answer','') not in ('again','later','enough') then
        raise exception '본인이 참여한 인증 약속에서만 응답할 수 있어요.';
      end if;
      insert into app_private.meeting_followups values(mid,uid,body->>'answer',t) on conflict do nothing;
      if found then perform app_private.event(uid,'followup_submitted',mid); end if;
    when 'memory_save','memory_delete' then
      perform app_private.require_experience(uid,'group_memories');
      if not app_private.attended_verified(uid,mid) then raise exception '본인이 참석한 만남의 기록만 남길 수 있어요.'; end if;
      if action='memory_delete' then
        delete from app_private.group_memories where meeting_id=mid and owner_id=uid;
      else
        if length(trim(coalesce(body->>'note',''))) not between 1 and 300
          or jsonb_typeof(body->'revisit') is distinct from 'boolean' then raise exception '한 줄 기록을 확인해 주세요.'; end if;
        insert into app_private.group_memories values(mid,uid,trim(body->>'note'),(body->>'revisit')::boolean,t)
          on conflict(meeting_id) do update set note=excluded.note,revisit=excluded.revisit,updated_at=t
          where group_memories.owner_id=uid;
        if not found then raise exception '작성자만 이 기록을 고칠 수 있어요.'; end if;
        perform app_private.event(uid,'memory_saved',mid);
      end if;
    when 'quest_start','quest_complete' then
      perform app_private.require_experience(uid,'group_quests');
      if gid is null or not app_private.open_group(gid) then raise exception '활성 그룹에서만 퀘스트를 진행할 수 있어요.'; end if;
      season_month:=date_trunc('month',t at time zone 'Asia/Seoul')::date;
      choice:=body->>'quest';
      if action='quest_start' then
        if not exists(select 1 from app_private.quest_templates q join app_private.activities a on a.id=q.activity_id
          where q.id=choice and app_private.activity_visible(a)) then raise exception '진행할 수 없는 퀘스트예요.'; end if;
        insert into app_private.group_quests values(gid,choice,season_month,t,null) on conflict do nothing;
        if found then perform app_private.event(uid,'quest_started',gid); end if;
      else
        if (body->'confirmed') is distinct from 'true'::jsonb then raise exception '활동을 함께 마쳤는지 확인해 주세요.'; end if;
        update app_private.group_quests set completed_at=t
          where group_id=gid and quest=choice and season=season_month and completed_at is null;
        if found then perform app_private.event(uid,'quest_completed',gid);
        elsif not exists(select 1 from app_private.group_quests where group_id=gid and quest=choice and season=season_month)
          then raise exception '이번 달에 시작한 퀘스트만 완료할 수 있어요.'; end if;
      end if;
    when 'role_claim','role_release' then
      perform app_private.require_experience(uid,'group_planner');
      if gid is null or not app_private.open_group(gid) then raise exception '활성 그룹에서만 역할을 정할 수 있어요.'; end if;
      choice:=body->>'role';
      if action='role_release' then
        delete from app_private.group_plan_roles where group_id=gid and activity_id=aid and role=choice and assignee=uid;
      else
        if not exists(select 1 from app_private.activities a where a.id=aid and app_private.activity_visible(a) and choice=any(a.roles)) then
          raise exception '준비 목록에 있는 역할을 골라 주세요.';
        end if;
        insert into app_private.group_plan_roles values(gid,aid,choice,uid)
          on conflict(group_id,activity_id,role) do update set assignee=excluded.assignee
          where group_plan_roles.assignee=uid or not app_private.member(group_plan_roles.assignee,gid);
        if not found then raise exception '이미 다른 친구가 맡은 역할이에요.'; end if;
      end if;
    when 'preferences' then
      insert into app_private.experience_preferences(user_id,groups,meetings,saved_events,trends,quests,followups,quiet_from,quiet_until)
      values(uid,(body->>'groups')::boolean,(body->>'meetings')::boolean,(body->>'saved_events')::boolean,
        (body->>'trends')::boolean,(body->>'quests')::boolean,(body->>'followups')::boolean,(body->>'quiet_from')::int,(body->>'quiet_until')::int)
      on conflict(user_id) do update set groups=excluded.groups,meetings=excluded.meetings,saved_events=excluded.saved_events,
        trends=excluded.trends,quests=excluded.quests,followups=excluded.followups,quiet_from=excluded.quiet_from,quiet_until=excluded.quiet_until;
    else raise exception '지원하지 않는 그룹 요청입니다.';
  end case;
  return jsonb_build_object('ok',true);
end $$;

alter table app_private.availability_windows enable row level security;
alter table app_private.group_memories enable row level security;
alter table app_private.meeting_followups enable row level security;
alter table app_private.quest_templates enable row level security;
alter table app_private.group_quests enable row level security;
alter table app_private.group_plan_roles enable row level security;
alter table app_private.experience_preferences enable row level security;
alter table app_private.experience_notices enable row level security;
revoke execute on function app_private.attended_verified(uuid,uuid),app_private.group_windows(uuid),app_private.group_experience(uuid,uuid)
  from public,anon,authenticated;
revoke execute on function public.group_experience_read(text,jsonb),public.group_experience_write(text,jsonb) from public,anon;
grant execute on function public.group_experience_read(text,jsonb),public.group_experience_write(text,jsonb) to authenticated;
