-- Existing active rooms keep their terms. A policy is copied only when a four-person offer activates.
create table app_private.friend_engagement_policy (
  singleton boolean primary key default true check(singleton),
  enabled boolean not null default true,
  version int not null default 1 check(version>0),
  trial_hours int not null default 48 check(trial_hours between 12 and 168),
  extension_hours int not null default 24 check(extension_hours between 1 and 72),
  max_extensions int not null default 1 check(max_extensions between 0 and 1),
  agreement_quorum int not null default 3 check(agreement_quorum between 3 and 4),
  extension_quorum int not null default 3 check(extension_quorum between 3 and 4),
  deadline_notice_hours int not null default 12 check(deadline_notice_hours between 1 and trial_hours)
);
insert into app_private.friend_engagement_policy default values;

create table app_private.friend_group_identity (
  room uuid primary key references public.groups on delete cascade,
  title text not null,
  theme_key text not null,
  interests text[] not null default '{}',
  description text not null
);

create table app_private.friend_group_engagement (
  room uuid primary key references public.groups on delete cascade,
  state text not null default 'TRIAL' check(state in ('TRIAL','EXTENDED','ACTIVITY_AGREED','ESTABLISHED','EXPIRED','CLOSED')),
  activated_at timestamptz not null,
  original_deadline timestamptz not null,
  deadline timestamptz not null,
  extension_count int not null default 0 check(extension_count between 0 and 1),
  agreed_activity uuid,
  agreed_version int,
  established_activity uuid,
  established_at timestamptz,
  ended_at timestamptz,
  policy_version int not null,
  extension_hours int not null,
  max_extensions int not null,
  agreement_quorum int not null,
  extension_quorum int not null,
  deadline_notice_hours int not null,
  notice_deadline timestamptz,
  next_check_at timestamptz
);
create index friend_engagement_due on app_private.friend_group_engagement(next_check_at,room)
  where next_check_at is not null;

create table app_private.friend_engagement_extensions (
  room uuid references app_private.friend_group_engagement on delete cascade,
  viewer uuid references public.profiles on delete cascade,
  agreed_at timestamptz not null,
  primary key(room,viewer)
);

-- A vote indicates availability. Agreement records a separate, free decision on the final terms.
create table app_private.friend_engagement_agreements (
  activity uuid references app_private.friend_group_activities on delete cascade,
  version int not null,
  viewer uuid references public.profiles on delete cascade,
  agreed_at timestamptz not null,
  primary key(activity,version,viewer)
);

alter table app_private.friend_engagement_policy enable row level security;
alter table app_private.friend_group_identity enable row level security;
alter table app_private.friend_group_engagement enable row level security;
alter table app_private.friend_engagement_extensions enable row level security;
alter table app_private.friend_engagement_agreements enable row level security;
revoke all on app_private.friend_engagement_policy,app_private.friend_group_identity,app_private.friend_group_engagement,
  app_private.friend_engagement_extensions,app_private.friend_engagement_agreements from public,anon,authenticated;

-- For a write delayed by the shared advisory lock, observe the clock after acquiring the lock.
create function app_private.friend_engagement_clock() returns timestamptz
language sql volatile set search_path='' as $$
  select case when app_private.mock() then app_private.clock() else clock_timestamp() end
$$;

create function app_private.friend_engagement_open(gid uuid) returns boolean
language sql stable set search_path='' as $$
  select not exists(select 1 from app_private.friend_group_engagement e where e.room=gid
    and (e.state in ('EXPIRED','CLOSED')
      or (e.state in ('TRIAL','EXTENDED') and e.deadline<=app_private.friend_engagement_clock())
      or (e.state='ACTIVITY_AGREED' and e.extension_count>=e.max_extensions
        and greatest(e.deadline,e.next_check_at)<=app_private.friend_engagement_clock())))
$$;

create or replace function app_private.friend_room(uid uuid,gid uuid) returns boolean
language sql stable set search_path='' as $$
  select app_private.active(uid) and app_private.member(uid,gid) and app_private.friend_engagement_open(gid)
    and exists(select 1 from app_private.friend_group_matches m where m.room=gid and m.state='ACTIVE')
$$;

create or replace function app_private.open_group(gid uuid) returns boolean
language sql stable set search_path='' as $$
  select coalesce((select g.status in ('ACTIVE','MEETING_SCHEDULED','VERIFIED') and case when m.id is not null then
      m.state='ACTIVE' and app_private.friend_engagement_open(gid) and app_private.member_count(gid)>=2
    else (g.first_verified_at is not null or g.deadline>app_private.clock())
      and app_private.member_count(gid)>=(select group_min from public.app_config) end
    from public.groups g left join app_private.friend_group_matches m on m.room=g.id where g.id=gid),false)
$$;

create or replace function public.can_read_group_chat(gid uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select app_private.active(auth.uid()) and app_private.member(auth.uid(),gid)
    and exists(select 1 from public.groups where id=gid and activated_at is not null)
    and app_private.friend_engagement_open(gid) and app_private.friend_intro_complete(auth.uid(),gid)
$$;

create function app_private.friend_identity_snapshot(mid uuid,gid uuid) returns void
language plpgsql set search_path='' as $$
declare shared text[]; theme text; title text; description text;
begin
  if (select count(*) from app_private.friend_group_queue q where q.match=mid and q.state='ACTIVE'
    and q.share_basics and app_private.friend_match_eligible(q))=4 then
    select array(select p.label from app_private.friend_group_queue q
      cross join lateral unnest(app_private.friend_match_interests(q)) k(id) join public.interests p on p.id=k.id
      where q.match=mid and q.state='ACTIVE' group by p.id,p.label having count(distinct q.uid)=4 order by p.id),
      (select p.id from app_private.friend_group_queue q
        cross join lateral unnest(app_private.friend_match_interests(q)) k(id) join public.interests p on p.id=k.id
        where q.match=mid and q.state='ACTIVE' group by p.id having count(distinct q.uid)=4 order by p.id limit 1)
    into shared,theme;
    if theme is not null then
      title:=shared[1]||' 좋아하는 우리';
      description:='네 명 모두 고른 공통 관심사예요.';
    else
      -- The matching interest catalog has fewer entries than the activity catalog. Keep the mapping explicit.
      with category_links(interest,category) as (values
        ('coffee','food'),('food','food'),('walk','outdoor'),('run','outdoor'),('photo','culture'),
        ('book','culture'),('show','culture'),('movie','culture'),('music','culture'),('game','culture'))
      select 'category:'||l.category,case l.category when 'food' then '카페와 맛집 좋아하는 우리'
        when 'outdoor' then '밖에서 움직이기 좋아하는 우리' else '문화와 취미를 즐기는 우리' end
      into theme,title
      from app_private.friend_group_queue q cross join lateral unnest(app_private.friend_match_interests(q)) k(id)
      join category_links l on l.interest=k.id where q.match=mid and q.state='ACTIVE'
      group by l.category having count(distinct q.uid)=4 order by l.category limit 1;
      if theme is not null then description:='네 명 모두 이 분야에 관심이 있어요.'; end if;
    end if;
    if theme is null then
      select 'purpose:'||q.purpose,case q.purpose when 'study' then '함께 공부할 친구들'
        when 'hobby' then '취미를 함께할 친구들' when 'exercise' then '함께 운동할 친구들' else '동네에서 만날 친구들' end
      into theme,title from app_private.friend_group_queue q where q.match=mid and q.state='ACTIVE'
      group by q.purpose having count(*)=4;
      if theme is not null then description:='그룹원 모두 같은 만남 목적을 선택했어요.'; end if;
    end if;
    if theme is null then
      select 'time:'||s.slot,case s.slot when 'WEEKEND' then '주말을 함께할 친구들'
        else '평일에 만나기 좋은 친구들' end into theme,title
      from app_private.friend_group_queue q cross join lateral unnest(q.schedule) s(slot)
      where q.match=mid and q.state='ACTIVE' group by s.slot having count(distinct q.uid)=4 order by s.slot limit 1;
      if theme is not null then description:='함께 만나기 편한 시간대가 있어요.'; end if;
    end if;
  end if;
  insert into app_private.friend_group_identity(room,title,theme_key,interests,description)
    values(gid,coalesce(title,'가까운 곳에서 만난 친구들'),coalesce(theme,'nearby'),coalesce(shared,'{}'),
      coalesce(description,'서로 만날 수 있는 생활권을 고려했어요.')) on conflict(room) do nothing;
end $$;

create function app_private.friend_identity_view(who uuid,gid uuid) returns jsonb
language sql stable set search_path='' as $$
  select case when app_private.friend_room(who,gid) and exists(select 1 from public.groups g where g.id=gid) then
    coalesce((select jsonb_build_object('title',i.title,'themeKey',i.theme_key,'interests',i.interests,'description',i.description)
      from app_private.friend_group_identity i join app_private.friend_group_matches m on m.room=i.room where i.room=gid
      and (i.theme_key='nearby' or (select count(*) from app_private.friend_group_queue q where q.match=m.id
        and q.state='ACTIVE' and q.share_basics and app_private.friend_match_eligible(q))=4)),
      jsonb_build_object('title','내 친구 그룹','themeKey','nearby','interests','[]'::jsonb,
        'description','생활권과 가능한 시간대를 바탕으로 만났어요.')) end
$$;

create function app_private.friend_engagement_track() returns trigger
language plpgsql set search_path='' as $$
declare policy app_private.friend_engagement_policy; started timestamptz;
begin
  if old.state='PROPOSED' and new.state='ACTIVE' and new.activation_v113 then
    perform app_private.friend_identity_snapshot(new.id,new.room);
    select * into policy from app_private.friend_engagement_policy;
    if policy.enabled then
      select g.activated_at into started from public.groups g where g.id=new.room;
      insert into app_private.friend_group_engagement(room,activated_at,original_deadline,deadline,policy_version,
        extension_hours,max_extensions,agreement_quorum,extension_quorum,deadline_notice_hours,next_check_at)
      values(new.room,started,started+make_interval(hours=>policy.trial_hours),started+make_interval(hours=>policy.trial_hours),
        policy.version,policy.extension_hours,policy.max_extensions,policy.agreement_quorum,policy.extension_quorum,
        policy.deadline_notice_hours,started+make_interval(hours=>policy.trial_hours-policy.deadline_notice_hours));
      perform app_private.event(null,'friend_engagement_trial',new.room);
    end if;
  elsif new.state='CLOSED' and old.state='ACTIVE' then
    update app_private.friend_group_engagement set state='CLOSED',ended_at=app_private.friend_engagement_clock(),next_check_at=null
      where room=new.room and state not in ('EXPIRED','CLOSED');
    if found then perform app_private.event(null,'friend_engagement_closed',new.room); end if;
  end if;
  return new;
end $$;
create trigger friend_engagement_track after update of state on app_private.friend_group_matches
  for each row when (old.state is distinct from new.state) execute function app_private.friend_engagement_track();

create function app_private.friend_engagement_roster(gid uuid) returns setof uuid
language sql stable set search_path='' as $$
  select q.uid from app_private.friend_group_matches m join app_private.friend_group_queue q on q.match=m.id
  where m.room=gid and m.state='ACTIVE' and q.state='ACTIVE' and app_private.member(q.uid,gid)
    and app_private.friend_match_eligible(q)
$$;

create function app_private.friend_agreement_eligible(who uuid, p app_private.v7_proposals, gid uuid) returns boolean
language sql stable set search_path='' as $$
  select p.id is not null and p.friend_activity=p.id and exists(select 1 from app_private.friend_group_activities a
    join app_private.v7_venues v on v.id=p.venue and v.enabled
    join app_private.v7_participants m on (m.proposal_id,m.user_id)=(p.id,who) and m.status<>'WITHDRAWN'
    where a.id=p.id and a.room=gid and a.peer is null and a.state<>'CANCELLED' and a.chosen is not null
      and p.status in ('CONSENT_PENDING','CONFIRMED') and p.budget>=0
      and who in (select app_private.friend_engagement_roster(gid)) and app_private.friend_intro_complete(who,gid)
      and not app_private.discovery_blocked(who,p.host))
$$;

create function app_private.friend_engagement_quorum(people uuid[]) returns int
language sql stable set search_path='' as $$
  -- A blocked pair may not count towards quorum. For four people only the
  -- full attendance and each possible three-person subset can qualify.
  select coalesce(max(cardinality(s.members)),0)
  from (select null::uuid as omitted union all select unnest(people)) x
  cross join lateral (select array(select p from unnest(people) p where p is distinct from x.omitted) members) s
  where not exists(select 1 from unnest(s.members) a cross join unnest(s.members) b
    where a<b and app_private.discovery_blocked(a,b))
$$;

create function app_private.friend_agreement_count(pid uuid,pversion int,gid uuid,cutoff timestamptz,viewer uuid default null)
returns int language sql stable set search_path='' as $$
  select app_private.friend_engagement_quorum(array(
    select x.viewer from app_private.friend_engagement_agreements x
    join app_private.v7_proposals p on (p.id,p.version)=(x.activity,x.version)
    where (x.activity,x.version)=(pid,pversion) and x.agreed_at<cutoff
      and app_private.friend_agreement_eligible(x.viewer,p,gid)
      and ($5 is null or not app_private.discovery_blocked($5,x.viewer))
  ))
$$;

create function app_private.friend_extension_count(gid uuid,viewer uuid default null) returns int
language sql stable set search_path='' as $$
  select app_private.friend_engagement_quorum(array(select x.viewer from app_private.friend_engagement_extensions x
    where x.room=gid and x.viewer in (select app_private.friend_engagement_roster(gid))
      and ($2 is null or not app_private.discovery_blocked($2,x.viewer))))
$$;

create function app_private.friend_engagement_notice(gid uuid, heading text, copy text, path text, omit_voted boolean default false)
returns void language sql set search_path='' as $$
  insert into public.notifications(user_id,title,body,path,created_at)
  select m.user_id,heading,copy,path,app_private.clock()
  from public.group_members m join public.private_user_data d on d.user_id=m.user_id
  where m.group_id=gid and m.left_at is null and d.notifications_enabled and app_private.active(m.user_id)
    and (not omit_voted or not exists(select 1 from app_private.friend_engagement_extensions x where (x.room,x.viewer)=(gid,m.user_id)))
$$;

create function app_private.friend_engagement_sync(gid uuid) returns void
language plpgsql set search_path='' as $$
declare e app_private.friend_group_engagement; p app_private.v7_proposals; t timestamptz; finish timestamptz; check_at timestamptz;
begin
  -- Callers use the same transaction gate as departure, payments, and check-in.
  select * into e from app_private.friend_group_engagement where room=gid for update;
  if not found or e.state in ('EXPIRED','CLOSED') then return; end if;
  t:=app_private.friend_engagement_clock();
  if e.state='ESTABLISHED' then
    if t>=e.next_check_at then
      insert into public.notifications(user_id,title,body,path,created_at)
      select m.user_id,'첫 만남을 이어가 보세요','함께한 친구와 다시 이야기하거나 다음 활동을 고를 수 있어요.',
        '/my-group?activity='||e.established_activity,t
      from app_private.v7_participants m join public.private_user_data d on d.user_id=m.user_id
      where m.proposal_id=e.established_activity and m.status='JOINED' and m.checked_at is not null
        and d.notifications_enabled and app_private.active(m.user_id);
      update app_private.friend_group_engagement set next_check_at=null where room=gid;
    end if;
    return;
  end if;

  select v.* into p from app_private.v7_proposals v join app_private.friend_group_activities a on a.id=v.friend_activity
    where a.room=gid and a.peer is null and v.verified_at is not null and v.status='CONFIRMED'
      and e.state='ACTIVITY_AGREED' and (v.id,v.version)=(e.agreed_activity,e.agreed_version)
    order by v.verified_at,v.id limit 1;
  if p.id is not null then
    check_at:=greatest(p.ends_at,p.starts_at+(select make_interval(mins=>checkin_after) from public.app_config)+interval '1 microsecond');
    update app_private.friend_group_engagement set state='ESTABLISHED',established_activity=p.id,established_at=p.verified_at,
      next_check_at=check_at where room=gid;
    perform app_private.event(null,'friend_engagement_established',gid);
    return;
  end if;

  select v.* into p from app_private.v7_proposals v join app_private.friend_group_activities a on a.id=v.friend_activity
    cross join public.app_config c
    where a.room=gid and a.peer is null and v.status in ('CONSENT_PENDING','CONFIRMED')
      and (v.status='CONSENT_PENDING' and t<v.expires_at or v.status='CONFIRMED' and t<=v.starts_at+make_interval(mins=>c.checkin_after))
      and (v.id=e.agreed_activity and v.version=e.agreed_version or t<e.deadline)
      and app_private.friend_agreement_count(v.id,v.version,gid,e.deadline)>=e.agreement_quorum
    order by (v.id=e.agreed_activity) desc nulls last,v.starts_at,v.id limit 1;
  if p.id is not null then
    -- Existing check-in accepts the exact closing timestamp.
    check_at:=case when p.status='CONSENT_PENDING' then p.expires_at
      else p.starts_at+(select make_interval(mins=>checkin_after) from public.app_config)+interval '1 microsecond' end;
    if e.state<>'ACTIVITY_AGREED' or (e.agreed_activity,e.agreed_version) is distinct from (p.id,p.version) then
      update app_private.friend_group_engagement set state='ACTIVITY_AGREED',agreed_activity=p.id,agreed_version=p.version,
        next_check_at=check_at
      where room=gid;
      perform app_private.event(null,'friend_engagement_agreed',gid);
      perform app_private.friend_engagement_notice(gid,'첫 활동 참여 의사가 모였어요','활동에서 내 참가 조건을 확인해 주세요.','/my-group?activity='||p.id);
    else
      update app_private.friend_group_engagement set next_check_at=check_at where room=gid;
    end if;
    return;
  end if;

  if e.state='ACTIVITY_AGREED' then
    -- A changed or cancelled agreement returns to the existing deadline. One replan may use the same extension allowance.
    finish:=e.deadline;
    if t>=finish and e.extension_count<e.max_extensions then
      finish:=t+make_interval(hours=>e.extension_hours);
      e.extension_count:=e.extension_count+1;
      perform app_private.event(null,'friend_engagement_replan',gid);
    end if;
    update app_private.friend_group_engagement set state=case when e.extension_count>0 then 'EXTENDED' else 'TRIAL' end,
      deadline=finish,extension_count=e.extension_count,agreed_activity=null,agreed_version=null,
      next_check_at=case when e.notice_deadline=finish then finish else greatest(t,finish-make_interval(hours=>e.deadline_notice_hours)) end
      where room=gid returning * into e;
  end if;

  if t>=e.deadline then
    update app_private.friend_group_engagement set state='EXPIRED',ended_at=t,next_check_at=null where room=gid;
    perform app_private.friend_engagement_notice(gid,'초기 소셜링이 종료됐어요','이미 연결된 친구와 약속은 유지돼요. 홈에서 다시 매칭받을 수 있어요.','/');
    perform app_private.bump_friend_room(gid);
    update app_private.friend_group_queue q set state='IDLE',match=null,intro_seen='{}'
      from app_private.friend_group_matches m where m.room=gid and q.match=m.id;
    update app_private.friend_group_matches set state='CLOSED',expires_at=t where room=gid and state='ACTIVE';
    update public.groups set status='EXPIRED' where id=gid and status in ('ACTIVE','MEETING_SCHEDULED','VERIFIED');
    perform app_private.event(null,'friend_engagement_expired',gid);
  elsif e.notice_deadline is distinct from e.deadline and t>=e.deadline-make_interval(hours=>e.deadline_notice_hours) then
    update app_private.friend_group_engagement set notice_deadline=e.deadline,next_check_at=e.deadline where room=gid;
    perform app_private.friend_engagement_notice(gid,'초기 소셜링 종료 예정','첫 활동과 남은 시간을 확인할 수 있어요.','/',e.state='TRIAL');
    perform app_private.event(null,'friend_engagement_deadline_notice',gid);
  end if;
end $$;

create or replace function app_private.friend_group_job() returns void language plpgsql set search_path='' as $$
declare gid uuid;
begin
  perform app_private.lock_state();
  for gid in select e.room from app_private.friend_group_engagement e
    where e.next_check_at<=app_private.friend_engagement_clock() order by e.next_check_at,e.room limit 100
  loop
    perform app_private.friend_engagement_sync(gid);
  end loop;
  perform app_private.friend_match_batch();
end $$;

create function app_private.friend_engagement_activity_changed() returns trigger
language plpgsql set search_path='' as $$
declare gid uuid;
begin
  if tg_table_name='v7_participants' then
    select a.room into gid from app_private.friend_group_activities a where a.id=new.proposal_id;
  else
    select a.room into gid from app_private.friend_group_activities a where a.id=new.friend_activity;
    if old.version=new.version and
      (new.activity,new.venue,new.starts_at,new.ends_at,new.budget) is distinct from
      (old.activity,old.venue,old.starts_at,old.ends_at,old.budget)
      and exists(select 1 from app_private.friend_group_engagement e where e.room=gid)
    then raise exception '활동 조건을 변경할 때 활동 버전을 갱신해 주세요.'; end if;
  end if;
  if gid is not null then perform app_private.friend_engagement_sync(gid); end if;
  return new;
end $$;
create trigger friend_proposal_engagement_changed
  after update of status,version,verified_at,activity,venue,starts_at,ends_at,budget on app_private.v7_proposals
  for each row when (new.friend_activity is not null and new is distinct from old)
  execute function app_private.friend_engagement_activity_changed();
create trigger friend_participant_engagement_changed
  after update of status on app_private.v7_participants for each row
  when (new.status='WITHDRAWN' and new.status is distinct from old.status)
  execute function app_private.friend_engagement_activity_changed();

-- An already created appointment retains its roster and normal settlement after trial expiry.
-- General chat, profile, introductions and new group activity remain behind friend_room.
create function app_private.friend_expired_appointment_member(who uuid,pid uuid,gid uuid) returns boolean
language sql stable set search_path='' as $$
  select app_private.active(who) and app_private.member(who,gid) and exists(
    select 1 from app_private.friend_group_engagement e
    join app_private.friend_group_activities a on a.room=e.room and a.id=pid
    join app_private.v7_proposals p on p.friend_activity=a.id
    join app_private.v7_participants m on (m.proposal_id,m.user_id)=(p.id,who)
    where e.room=gid and e.state<>'CLOSED' and not app_private.friend_engagement_open(gid)
      and p.status in ('CONSENT_PENDING','CONFIRMED')
      and p.created_at<coalesce(e.ended_at,greatest(e.deadline,e.next_check_at)) and m.status<>'WITHDRAWN'
      and not app_private.discovery_blocked(who,p.host))
$$;

create or replace function app_private.friend_activity_visible(a app_private.friend_group_activities,who uuid) returns boolean
language sql stable set search_path='' as $$
  select (app_private.friend_room(who,a.room) and
    (a.system_template is not null or a.proposer=who or app_private.friend_room_pair(who,a.proposer,a.room)) and
    (a.peer is null or (who in (a.proposer,a.peer) and app_private.friend_pair_contact(a.proposer,a.peer,a.room))) and
    (not a.deposit_required or a.chosen is not null or app_private.friend_intro_complete(who,a.room)))
    or (a.chosen is not null and a.deposit_required and app_private.friend_expired_appointment_member(who,a.id,a.room))
$$;

create or replace function app_private.friend_intro_complete(who uuid,gid uuid) returns boolean
language sql stable set search_path='' as $$
  select not exists(select 1 from app_private.friend_group_matches m where m.room=gid and m.activation_v113)
    or exists(select 1 from app_private.friend_group_queue q join app_private.friend_group_matches m on m.id=q.match
      where q.uid=who and q.state='ACTIVE' and m.room=gid and app_private.friend_match_eligible(q)
      and not exists(select 1 from app_private.friend_group_queue peer where peer.match=m.id and peer.state='ACTIVE'
        and not peer.uid=any(q.intro_seen) and app_private.friend_match_eligible(peer)
        and app_private.friend_room_pair(who,peer.uid,gid)))
    or (not app_private.friend_engagement_open(gid) and exists(select 1 from app_private.friend_group_activities a
      where a.room=gid and a.chosen is not null and app_private.friend_expired_appointment_member(who,a.id,gid)))
$$;

create or replace function app_private.v7_safe_roster(who uuid,p app_private.v7_proposals) returns boolean
language sql stable set search_path='' as $$
  select case when p.friend_activity is null then app_private.v7_safe_roster_before_friend_commitment(who,p)
    else not exists(
      select 1 from app_private.v7_participants m
      left join app_private.friend_group_activities a on a.id=p.friend_activity
      where m.proposal_id=p.id and m.status='JOINED' and (
        a.id is null or not (app_private.friend_room(m.user_id,a.room) or app_private.friend_expired_appointment_member(m.user_id,p.id,a.room))
        or (m.user_id<>who and app_private.discovery_blocked(who,m.user_id)))
    ) and not exists(
      select 1 from app_private.v7_participants a join app_private.v7_participants b
        on b.proposal_id=a.proposal_id and a.user_id<b.user_id
      where a.proposal_id=p.id and a.status='JOINED' and b.status='JOINED'
        and app_private.discovery_blocked(a.user_id,b.user_id)
    ) end
$$;

create function app_private.friend_engagement_status(who uuid,sync_due boolean) returns jsonb
language plpgsql set search_path='' as $$
declare payload jsonb; gid uuid; e app_private.friend_group_engagement; identity jsonb; t timestamptz;
begin
  select m.room into gid from app_private.friend_group_queue q
    join app_private.friend_group_matches m on m.id=q.match
    where q.uid=who and q.state='ACTIVE' and m.state='ACTIVE';
  if gid is not null and sync_due then perform app_private.friend_engagement_sync(gid); end if;
  payload:=app_private.friend_group_status(who);
  t:=app_private.friend_engagement_clock();
  if payload->>'state'='ACTIVE' then
    gid:=(payload->>'room')::uuid;
    identity:=app_private.friend_identity_view(who,gid);
    select * into e from app_private.friend_group_engagement where room=gid;
  elsif payload->>'state'='IDLE' then
    select x.* into e from app_private.friend_group_engagement x
      join public.group_members member on member.group_id=x.room and member.user_id=who
      where x.state in ('EXPIRED','CLOSED') order by x.ended_at desc nulls last,x.room limit 1;
  end if;
  return payload||jsonb_build_object('identity',identity,'engagement',case when e.room is not null then
    jsonb_build_object('room',e.room,'state',e.state,'activatedAt',e.activated_at,
      'originalDeadline',e.original_deadline,'deadline',e.deadline,'serverTime',t,
      'deadlineNotice',e.state in ('TRIAL','EXTENDED') and t>=e.deadline-make_interval(hours=>e.deadline_notice_hours),
      'extensionHours',e.extension_hours,'extensionQuorum',e.extension_quorum,'extensionCount',e.extension_count,
      'extensionVotes',case when e.state='TRIAL' then app_private.friend_extension_count(e.room,who) else 0 end,
      'extensionVoted',e.state='TRIAL' and exists(select 1 from app_private.friend_engagement_extensions x where (x.room,x.viewer)=(e.room,who)),
      'canExtend',e.state='TRIAL' and t<e.deadline and e.extension_count<e.max_extensions
        and who in (select app_private.friend_engagement_roster(e.room)),
      'agreedActivity',case when e.state in ('ACTIVITY_AGREED','ESTABLISHED') then e.agreed_activity end,
      'establishedActivity',case when e.state='ESTABLISHED' then e.established_activity end) end);
end $$;

create function app_private.friend_engagement_extend(who uuid,gid uuid,agrees boolean) returns void
language plpgsql set search_path='' as $$
declare e app_private.friend_group_engagement; t timestamptz; until_at timestamptz;
begin
  if agrees is null or who not in (select app_private.friend_engagement_roster(gid)) then
    raise exception '내 그룹에서 연장 의사를 확인해 주세요.';
  end if;
  perform app_private.friend_engagement_sync(gid);
  select * into e from app_private.friend_group_engagement where room=gid for update;
  t:=app_private.friend_engagement_clock();
  if e.state is null or e.state<>'TRIAL' or e.extension_count>=e.max_extensions or t>=e.deadline then
    raise exception '현재 그룹은 연장 의사를 변경할 수 없어요.';
  end if;
  if agrees then
    insert into app_private.friend_engagement_extensions values(gid,who,t) on conflict do nothing;
    if found then
      if not exists(select 1 from public.audit_logs l where l.event='friend_engagement_extension_requested' and l.entity=gid) then
        perform app_private.friend_engagement_notice(gid,'그룹 소셜링 시간 연장 요청','홈에서 연장 여부를 선택할 수 있어요.','/',true);
      end if;
      perform app_private.event(who,'friend_engagement_extension_requested',gid);
    end if;
  else
    delete from app_private.friend_engagement_extensions where (room,viewer)=(gid,who);
  end if;
  if app_private.friend_extension_count(gid)>=e.extension_quorum then
    until_at:=e.original_deadline+make_interval(hours=>e.extension_hours);
    update app_private.friend_group_engagement set state='EXTENDED',deadline=until_at,extension_count=extension_count+1,
      next_check_at=until_at-make_interval(hours=>e.deadline_notice_hours) where room=gid;
    perform app_private.event(null,'friend_engagement_extended',gid);
    perform app_private.friend_engagement_notice(gid,'그룹 소셜링 시간이 연장됐어요','홈에서 새 종료 시각과 첫 활동을 확인해 주세요.','/');
  end if;
end $$;

create function app_private.friend_engagement_agreement(who uuid,pid uuid,requested_version int default null,agrees boolean default null)
returns jsonb language plpgsql set search_path='' as $$
declare gid uuid; e app_private.friend_group_engagement; p app_private.v7_proposals; t timestamptz; writable boolean; voted boolean;
begin
  select a.room into gid from app_private.friend_group_activities a where a.id=pid;
  if not app_private.friend_room(who,gid) or not app_private.friend_intro_complete(who,gid) then return null; end if;
  if agrees is not null then perform app_private.friend_engagement_sync(gid); end if;
  select * into e from app_private.friend_group_engagement where room=gid;
  select * into p from app_private.v7_proposals where id=pid and friend_activity=id;
  if e.room is null or p.id is null or not app_private.friend_agreement_eligible(who,p,gid) then return null; end if;
  t:=app_private.friend_engagement_clock();
  select exists(select 1 from app_private.friend_engagement_agreements x where (x.activity,x.version,x.viewer)=(pid,p.version,who)) into voted;
  writable:=coalesce(e.state in ('TRIAL','EXTENDED','ACTIVITY_AGREED') and t<p.starts_at
    and (p.status='CONFIRMED' or t<p.expires_at)
    and (t<e.deadline or (voted and not coalesce(agrees,false) and e.state='ACTIVITY_AGREED' and e.agreed_activity=pid)),false);
  if agrees is not null then
    if requested_version is distinct from p.version or not writable then raise exception '최신 활동 조건을 다시 확인해 주세요.'; end if;
    if agrees then
      insert into app_private.friend_engagement_agreements values(pid,p.version,who,t) on conflict do nothing;
      if found then perform app_private.event(who,'friend_engagement_activity_consent',pid); end if;
    else
      delete from app_private.friend_engagement_agreements x where (x.activity,x.version,x.viewer)=(pid,p.version,who);
    end if;
    perform app_private.friend_engagement_sync(gid);
    return coalesce(app_private.friend_engagement_agreement(who,pid),jsonb_build_object(
      'required',e.agreement_quorum,'count',0,'version',p.version,'canAgree',false,'agreed',false));
  end if;
  return jsonb_build_object('required',e.agreement_quorum,
    'count',app_private.friend_agreement_count(pid,p.version,gid,e.deadline,who),'version',p.version,'canAgree',writable,
    'agreed',voted);
end $$;

-- Reuse the existing public RPC contract and its auth/rate limits for legacy actions.
alter function public.friend_group(text,jsonb) set schema app_private;
alter function app_private.friend_group(text,jsonb) rename to friend_group_before_engagement;
create function public.friend_group(action text,body jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare who uuid:=auth.uid(); gid uuid; result jsonb;
begin
  if not app_private.active(who) then raise exception '가입 및 인증을 완료해 주세요.'; end if;
  if jsonb_typeof(body) is distinct from 'object' or length(body::text)>1800 then raise exception '그룹 조건을 확인해 주세요.'; end if;
  if action='activity_agreement' then return app_private.friend_engagement_agreement(who,(body->>'id')::uuid); end if;
  -- Polling only takes the shared lock while this user's group has a transition to process.
  if action='status' then
    select e.room into gid from app_private.friend_group_queue q join app_private.friend_group_matches m on m.id=q.match
      join app_private.friend_group_engagement e on e.room=m.room where q.uid=who and e.next_check_at<=app_private.friend_engagement_clock();
    if gid is not null then perform app_private.lock_state(); end if;
    if gid is null then return app_private.friend_engagement_status(who,false); end if;
    return app_private.friend_engagement_status(who,true);
  end if;
  if action in ('extend','agree_activity') then
    if jsonb_typeof(body->'agree') is distinct from 'boolean' then raise exception '참여 의사를 확인해 주세요.'; end if;
    perform app_private.lock_state();
    perform app_private.limit_action(who,'friend_engagement_write',40);
    if action='agree_activity' then
      result:=app_private.friend_engagement_agreement(who,(body->>'id')::uuid,(body->>'version')::int,(body->>'agree')::boolean);
      if result is null then raise exception '참여할 수 있는 활동에서 의사를 확인해 주세요.'; end if;
      return result;
    end if;
    perform app_private.friend_engagement_extend(who,(body->>'id')::uuid,(body->>'agree')::boolean);
    return app_private.friend_engagement_status(who,false);
  end if;
  if action in ('join','refresh','review','privacy','chat_entered','first_activity_seen') then
    perform app_private.lock_state();
    select m.room into gid from app_private.friend_group_queue q join app_private.friend_group_matches m on m.id=q.match
      join app_private.friend_group_engagement e on e.room=m.room where q.uid=who and e.next_check_at<=app_private.friend_engagement_clock();
    if gid is not null then perform app_private.friend_engagement_sync(gid); end if;
  end if;
  result:=app_private.friend_group_before_engagement(action,body);
  if jsonb_typeof(result) is distinct from 'object' then return result; end if;
  return app_private.friend_engagement_status(who,false);
exception when invalid_text_representation or numeric_value_out_of_range then
  raise exception '그룹 조건을 확인해 주세요.';
end $$;

-- The demo receipt reads the same individual attendance award as the live receipt.
alter function app_private.friend_commitment_view(uuid,app_private.v7_proposals) rename to friend_commitment_view_before_engagement;
create function app_private.friend_commitment_view(who uuid,p app_private.v7_proposals) returns jsonb
language sql stable set search_path='' as $$
  select app_private.friend_commitment_view_before_engagement(who,p) || jsonb_build_object('pointsEarned',(
    select f.delta from app_private.friend_points f where f.owner=who and f.dedupe='attended:'||p.id))
$$;
revoke all on function app_private.friend_commitment_view(uuid,app_private.v7_proposals),
  app_private.friend_commitment_view_before_engagement(uuid,app_private.v7_proposals) from public,anon,authenticated;

revoke all on function app_private.friend_engagement_clock(),app_private.friend_engagement_open(uuid),
  app_private.friend_identity_snapshot(uuid,uuid),app_private.friend_identity_view(uuid,uuid),app_private.friend_engagement_track(),
  app_private.friend_engagement_roster(uuid),app_private.friend_agreement_eligible(uuid,app_private.v7_proposals,uuid),
  app_private.friend_engagement_quorum(uuid[]),app_private.friend_agreement_count(uuid,int,uuid,timestamptz,uuid),
  app_private.friend_extension_count(uuid,uuid),app_private.friend_engagement_notice(uuid,text,text,text,boolean),
  app_private.friend_engagement_sync(uuid),app_private.friend_engagement_activity_changed(),
  app_private.friend_expired_appointment_member(uuid,uuid,uuid),app_private.friend_engagement_status(uuid,boolean),
  app_private.friend_engagement_extend(uuid,uuid,boolean),app_private.friend_engagement_agreement(uuid,uuid,int,boolean),
  app_private.friend_group_before_engagement(text,jsonb),public.friend_group(text,jsonb) from public,anon,authenticated;
grant execute on function public.friend_group(text,jsonb) to authenticated;
