create function app_private.friend_activity_visible(a app_private.friend_group_activities,who uuid) returns boolean
language sql stable set search_path='' as $$
  select app_private.friend_room(who,a.room) and
    (a.proposer=who or app_private.friend_room_pair(who,a.proposer,a.room)) and
    (a.peer is null or (who in (a.proposer,a.peer) and app_private.friend_pair_contact(a.proposer,a.peer,a.room)))
$$;
create function app_private.friend_activity_view(a app_private.friend_group_activities,who uuid) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('id',a.id,'title',a.title,'venue',a.venue,'budget',a.budget,
    'minutes',a.minutes,'minimum',a.minimum,'private',a.peer is not null,'mine',a.proposer=who,'state',a.state,
    'chosen',a.chosen,'options',a.options,'votes',coalesce((select jsonb_agg(tally order by idx) from (
      select v.idx,count(b.uid) tally from generate_subscripts(a.options,1) v(idx)
      left join app_private.friend_group_ballots b on b.activity=a.id and v.idx=any(b.choices)
        and app_private.friend_activity_visible(a,b.uid)
        and (b.uid=who or app_private.friend_room_pair(who,b.uid,a.room)) group by v.idx
    ) v),'[]'),
    'choices',coalesce((select b.choices from app_private.friend_group_ballots b where (b.activity,b.uid)=(a.id,who)),'{}'),
    'confirmed',coalesce((select b.confirmed from app_private.friend_group_ballots b where (b.activity,b.uid)=(a.id,who)),false),
    'attended',coalesce((select b.attended from app_private.friend_group_ballots b where (b.activity,b.uid)=(a.id,who)),false))
$$;

alter function app_private.v7_booking_overlaps(uuid,timestamptz,timestamptz,uuid) rename to v7_booking_overlaps_before_friend_groups;
create function app_private.v7_booking_overlaps(who uuid,starts timestamptz,finishes timestamptz,excluded uuid default null)
returns boolean language sql stable set search_path='' as $$
  select app_private.v7_booking_overlaps_before_friend_groups(who,starts,finishes,excluded) or exists(
    select 1 from app_private.friend_group_ballots b join app_private.friend_group_activities a on a.id=b.activity
    where b.uid=who and b.confirmed and a.state='CONFIRMED' and a.id is distinct from excluded
      and app_private.friend_activity_visible(a,who)
      and a.options[a.chosen]<finishes and a.options[a.chosen]+make_interval(mins=>a.minutes)>starts)
$$;

create function public.friend_activity(action text,body jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare who uuid:=auth.uid(); gid uuid:=(body->>'room')::uuid; aid uuid:=(body->>'id')::uuid;
  other uuid:=(body->>'peer')::uuid; a app_private.friend_group_activities;
  selected int:=(body->>'option')::int; picks int[]; times timestamptz[]; roster uuid[]; participant uuid;
  starts timestamptz; finishes timestamptz;
begin
  if not app_private.friend_room(who,gid) then raise exception '내 친구 그룹에서 확인해 주세요.'; end if;
  if jsonb_typeof(body) is distinct from 'object' or length(body::text)>2000 then raise exception '활동 정보를 확인해 주세요.'; end if;
  if action='list' then return coalesce((select jsonb_agg(app_private.friend_activity_view(v,who) order by v.created_at desc)
    from (select * from app_private.friend_group_activities x where x.room=gid
      and app_private.friend_activity_visible(x,who) order by x.created_at desc limit 30) v),'[]'); end if;
  perform app_private.lock_state();
  if not app_private.friend_room(who,gid) then raise exception '내 친구 그룹에서 확인해 주세요.'; end if;
  perform app_private.limit_action(who,'friend_group_activity',30);
  if action='propose' then
    if aid is null or jsonb_typeof(body->'options') is distinct from 'array' then raise exception '활동과 일정 후보를 입력해 주세요.'; end if;
    if exists(select 1 from app_private.friend_group_activities x where (x.id,x.room,x.proposer,x.peer)
      is not distinct from (aid,gid,who,other)) then return 'true'; end if;
    if other is not null and not (app_private.friend_pair_contact(who,other,gid) and app_private.friend_group_receive(other)) then
      raise exception '서로 관심을 확인한 그룹원에게만 2인 활동을 제안할 수 있어요.'; end if;
    if (select count(*) from app_private.friend_group_activities where proposer=who and state='VOTING'
      and created_at>=app_private.clock()-interval '1 day')>=3 then
      raise exception '열려 있는 제안을 확인하고 다시 시도해 주세요.'; end if;
    select array_agg(distinct t order by t) into times from
      (select value::timestamptz t from jsonb_array_elements_text(body->'options')) x;
    if not coalesce(cardinality(times) between 1 and 3 and times[1]>app_private.clock()
      and times[cardinality(times)]<=app_private.clock()+interval '60 days',false) then raise exception '60일 안의 활동 시간을 골라 주세요.'; end if;
    insert into app_private.friend_group_activities(id,room,proposer,peer,title,venue,budget,minutes,minimum,options)
      values(aid,gid,who,other,btrim(body->>'title'),btrim(body->>'venue'),(body->>'budget')::int,(body->>'minutes')::int,
        case when other is not null then 2 else (body->>'minimum')::int end,times);
    if other is not null then
      perform app_private.friend_points_record(who,'pair','pair:'||aid,aid,gid,other);
      perform app_private.notice(other,'2인 활동 제안','일정과 예상 비용을 확인하고 가능 시간을 선택해 주세요.','/my-group');
    else
      perform app_private.friend_points_record(who,'proposal','proposal:'||gid||':'||(app_private.clock() at time zone 'Asia/Seoul')::date,aid,gid);
    end if;
    perform app_private.event(who,'friend_group_activity_proposed',aid);
    return 'true';
  end if;
  select * into a from app_private.friend_group_activities x where (x.id,x.room)=(aid,gid);
  if not found or not app_private.friend_activity_visible(a,who) then raise exception '확인할 수 없는 활동이에요.'; end if;
  if action='vote' and a.state='VOTING' then
    if jsonb_typeof(body->'choices') is distinct from 'array' then raise exception '참여 가능한 시간을 선택해 주세요.'; end if;
    select coalesce(array_agg(distinct x), '{}') into picks from (select value::int x from jsonb_array_elements_text(body->'choices')) v;
    if exists(select 1 from unnest(picks) x where x<1 or x>cardinality(a.options) or a.options[x]<=app_private.clock())
      then raise exception '아직 참여할 수 있는 시간을 선택해 주세요.'; end if;
    insert into app_private.friend_group_ballots(activity,uid,choices) values(aid,who,picks)
      on conflict(activity,uid) do update set choices=excluded.choices;
    if cardinality(picks)>0 and who<>a.proposer then
      perform app_private.friend_points_record(who,'vote','vote:'||aid,aid,gid);
    end if;
  elsif action='confirm' and who=a.proposer and a.state='VOTING' then
    starts:=a.options[selected]; finishes:=starts+make_interval(mins=>a.minutes);
    if starts is null or starts<=app_private.clock() then raise exception '아직 참여할 수 있는 시간을 선택해 주세요.'; end if;
    select array_agg(b.uid) into roster from app_private.friend_group_ballots b where b.activity=aid
      and selected=any(b.choices) and app_private.friend_activity_visible(a,b.uid);
    if coalesce(cardinality(roster),0)<a.minimum or not (who=any(roster)) or exists(
      select 1 from unnest(roster) p cross join unnest(roster) q where p<q and not app_private.friend_room_pair(p,q,gid)
    ) then raise exception '제안자를 포함해 최소 인원 모두의 참여 의사가 필요해요.'; end if;
    if exists(select 1 from unnest(roster) p where app_private.v7_conflict(p,starts,finishes,aid)
      or exists(select 1 from app_private.experience_members m join app_private.experience_sessions s on s.cohort=m.cohort
        where m.uid=p and m.state='CONFIRMED' and s.starts_at<finishes and s.ends_at>starts)) then
      raise exception '이미 확정한 일정과 겹치는 사람이 있어요. 다른 시간을 선택해 주세요.'; end if;
    update app_private.friend_group_activities set (state,chosen)=('CONFIRMED',selected) where id=aid;
    update app_private.friend_group_ballots set confirmed=true where activity=aid and uid=any(roster);
    foreach participant in array roster loop
      perform app_private.friend_points_record(participant,'confirmed','confirmed:'||aid,aid,gid);
      if participant<>who then perform app_private.notice(participant,'그룹 활동 일정이 확정됐어요','내 그룹에서 시간과 장소를 확인해 주세요.','/my-group'); end if;
    end loop;
    perform app_private.event(who,'friend_group_activity_confirmed',aid);
  elsif action='attend' and a.state='CONFIRMED' and app_private.clock() between a.options[a.chosen]+make_interval(mins=>a.minutes)
    and a.options[a.chosen]+make_interval(mins=>a.minutes)+interval '7 days' then
    update app_private.friend_group_ballots set attended=true where activity=aid and uid=who and confirmed and not attended;
    if found then perform app_private.event(who,'friend_group_activity_attendance_self',aid); end if;
  elsif action='cancel' and who=a.proposer and (a.state='VOTING' or
    (a.state='CONFIRMED' and a.options[a.chosen]>app_private.clock())) then
    update app_private.friend_group_activities set state='CANCELLED' where id=aid;
  else raise exception '현재 활동 상태를 다시 확인해 주세요.';
  end if;
  return 'true';
exception when invalid_text_representation or not_null_violation or check_violation or invalid_datetime_format then
  raise exception '활동 이름, 장소, 인원, 비용과 시간을 확인해 주세요.';
end $$;

-- Associate an opt-in wish with its group without adding a second vote to supplier demand.
create table app_private.friend_group_wishes (
  room uuid references public.groups on delete cascade,
  uid uuid,
  activity text,
  region text,
  primary key(room,uid,activity,region),
  foreign key(uid,activity,region) references app_private.experience_wish_conditions on delete cascade
);
alter table app_private.friend_group_wishes enable row level security;
revoke all on app_private.friend_group_wishes from public,anon,authenticated;

alter function public.activity_demand(text,jsonb) set schema app_private;
alter function app_private.activity_demand(text,jsonb) rename to activity_demand_before_friend_group;
revoke all on function app_private.activity_demand_before_friend_group(text,jsonb) from public,anon,authenticated;

create function public.activity_demand(action text,body jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare who uuid:=auth.uid(); gid uuid:=(body->>'groupRoom')::uuid; result jsonb;
begin
  if gid is null then return app_private.activity_demand_before_friend_group(action,body); end if;
  perform app_private.lock_state();
  if not app_private.friend_room(who,gid) then raise exception '내 친구 그룹에서 희망 활동을 남겨 주세요.'; end if;
  if action='mine' then
    return (select coalesce(jsonb_agg(value order by value->>'expiresAt' desc),'[]'::jsonb)
      from jsonb_array_elements(app_private.activity_demand_before_friend_group(action,body-'groupRoom')) v(value)
      where exists(select 1 from app_private.friend_group_wishes w where (w.room,w.uid,w.activity,w.region)=
        (gid,who,v.value->>'activity',v.value->>'region')));
  end if;
  if action not in ('save','withdraw') then raise exception '희망 활동 요청을 확인해 주세요.'; end if;
  if action='withdraw' and not exists(select 1 from app_private.friend_group_wishes w
    where (w.room,w.uid,w.activity,w.region)=(gid,who,body->>'activity',body->>'region')) then
    raise exception '이 그룹에서 저장한 희망 활동을 선택해 주세요.';
  end if;
  result:=app_private.activity_demand_before_friend_group(action,body-'groupRoom');
  if action='save' then
    insert into app_private.friend_group_wishes(room,uid,activity,region)
      select gid,w.uid,w.activity,w.region from app_private.experience_wish_conditions w
      where (w.uid,w.activity)=(who,body->>'activity')
        and app_private.intent_normalize(w.region)=app_private.intent_normalize(body->>'region')
      order by w.region limit 1 on conflict do nothing;
  end if;
  return result;
end $$;
revoke all on function public.activity_demand(text,jsonb) from public,anon,authenticated;
grant execute on function public.activity_demand(text,jsonb) to authenticated;

create function app_private.friend_program_recommendations(gid uuid,who uuid) returns jsonb
language sql stable set search_path='' as $$
  with members as materialized (
    select q.uid,q.schedule,q.budget,l.region from app_private.friend_group_matches f
    join app_private.friend_group_queue q on q.match=f.id and q.state='ACTIVE'
    join public.user_locations l on l.user_id=q.uid
    where f.room=gid and app_private.friend_room(q.uid,gid) and (q.uid=who or app_private.friend_room_pair(who,q.uid,gid))
  ), pool as materialized (
    select p.title,p.activity,p.venue,p.region,c.id,c.price,c.capacity,c,slot.starts_at,slot.ends_at,a.label
    from app_private.experience_cohorts c join app_private.experience_programs p on p.id=c.program
    join app_private.intent_activities a on a.id=p.activity and a.active
    cross join lateral (select s.starts_at,s.ends_at from app_private.experience_sessions s
      where s.cohort=c.id order by s.starts_at limit 1) slot
    where c.status='RECRUITING' and c.opens_at<=app_private.clock() and c.closes_at>app_private.clock()
      and exists(select 1 from members m where app_private.intent_normalize(m.region)=app_private.intent_normalize(p.region))
      and app_private.joint_program_open(c) and app_private.joint_open_seats(c)>0
    order by slot.starts_at,c.id limit 80
  ), scored as (
    select p.*, app_private.joint_open_seats(p.c) seats, factors.*
    from pool p
    cross join lateral (select
      count(*) filter(where p.price<=m.budget) fits_budget,
      count(*) filter(where (case
        when extract(isodow from p.starts_at at time zone 'Asia/Seoul')>=6 then 'WEEKEND'
        when extract(hour from p.starts_at at time zone 'Asia/Seoul')<11 then 'WEEKDAY_MORNING'
        when extract(hour from p.starts_at at time zone 'Asia/Seoul')<14 then 'WEEKDAY_LUNCH'
        when extract(hour from p.starts_at at time zone 'Asia/Seoul')<18 then 'WEEKDAY_AFTERNOON'
        else 'WEEKDAY_EVENING' end)=any(m.schedule) and not app_private.v7_conflict(m.uid,p.starts_at,p.ends_at,p.id)) fits_time,
      count(*) filter(where exists(select 1 from public.user_interests u join public.interests i on i.id=u.interest_id
        where u.user_id=m.uid and (i.id=p.activity or i.label=p.label))) fits_interests,
      count(*) filter(where exists(select 1 from app_private.experience_attendance x
        join app_private.experience_sessions s on s.id=x.session join app_private.experience_cohorts c on c.id=s.cohort
        where x.uid=m.uid and x.source='HOST' and (p.c).program=c.program)) previous
      from members m) factors
  ), ranked as (
    select *, 3*fits_time+2*fits_budget+2*fits_interests-previous as score from scored
    where fits_budget>0 and fits_time>0
    order by score desc,price,starts_at,id limit 3
  )
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'title',title,'price',price,'venue',venue,
    'starts',starts_at,'minutes',ceil(extract(epoch from ends_at-starts_at)/60),'seats',seats,
    'reason',case when fits_interests>=2 then '생활권과 공통 관심사에 맞아요'
      when fits_time>=2 then '여러 그룹원의 가능한 시간대와 맞아요'
      else '그룹 생활권에서 가능한 시간과 예산을 찾았어요' end)
    order by score desc,price,starts_at,id),'[]') from ranked
$$;
revoke all on function app_private.friend_program_recommendations(uuid,uuid) from public,anon,authenticated;

create function public.friend_program(action text,body jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare who uuid:=auth.uid(); gid uuid:=(body->>'room')::uuid; cid uuid:=(body->>'id')::uuid;
  c app_private.experience_cohorts;
begin
  if not app_private.active(who) then raise exception '가입 및 인증을 완료해 주세요.'; end if;
  if action='recall_peers' then
    return coalesce((select jsonb_agg(z.uid order by z.uid) from app_private.experience_sessions e
      join app_private.friend_group_program_selections z on z.cohort=e.cohort
      where e.id=cid and app_private.friend_recall_pair(cid,who,z.uid) and app_private.activity_preference(z.uid)),'[]');
  end if;
  if action='operations' then
    select c0.* into c from app_private.experience_cohorts c0 join app_private.experience_programs p on p.id=c0.program
    where c0.id=cid and (not p.fixture or app_private.mock())
      and app_private.v82_partner_role(who,p.partner) in ('PLATFORM','ADMIN','OPERATOR');
    if not found then raise exception '이 프로그램의 운영 권한이 필요해요.'; end if;
    return (select jsonb_build_object('groups',count(distinct f.room),'confirmed',count(*))
      from app_private.friend_group_program_selections f join app_private.experience_members m
        on (m.cohort,m.uid)=(f.cohort,f.uid) and m.agreed=c.version and m.state='CONFIRMED'
      where (f.cohort,f.version)=(cid,c.version));
  end if;
  if action='rooms' then
    select * into c from app_private.experience_cohorts where id=cid;
    if not found or not app_private.experience_public(c) then return '[]'; end if;
    return coalesce((select jsonb_agg(jsonb_build_object('room',f.room,'selected',exists(select 1 from app_private.friend_group_program_selections z
      where (z.room,z.cohort,z.version,z.uid)=(f.room,f.cohort,f.version,who)),'confirmed',(
      select count(*) from app_private.friend_group_program_selections p join app_private.experience_members m
        on (m.cohort,m.uid)=(p.cohort,p.uid) and m.agreed=c.version and m.state='CONFIRMED'
      where (p.room,p.cohort,p.version)=(f.room,f.cohort,f.version) and (p.uid=who or app_private.friend_room_pair(who,p.uid,f.room))
    ))) from app_private.friend_group_programs f where (f.cohort,f.version)=(cid,c.version) and app_private.friend_room(who,f.room)),'[]');
  end if;
  if not app_private.friend_room(who,gid) then raise exception '내 친구 그룹에서 확인해 주세요.'; end if;
  if action='recommend' then return app_private.friend_program_recommendations(gid,who); end if;
  if action='list' then
    return coalesce((select jsonb_agg(jsonb_build_object('id',c2.id,'title',p.title,'price',c2.price) order by f.created_at desc)
      from app_private.friend_group_programs f join app_private.experience_cohorts c2 on (c2.id,c2.version)=(f.cohort,f.version)
      join app_private.experience_programs p on p.id=c2.program and app_private.experience_public(c2) where f.room=gid),'[]');
  end if;
  perform app_private.lock_state();
  perform app_private.limit_action(who,'friend_group_program',25);
  select * into c from app_private.experience_cohorts where id=cid;
  if not app_private.friend_room(who,gid) or not coalesce(app_private.joint_program_open(c),false) then
    raise exception '현재 모집 중인 프로그램을 확인해 주세요.'; end if;
  if action in ('select','unselect') and exists(select 1 from app_private.experience_members m
    where (m.cohort,m.uid,m.agreed)=(cid,who,c.version)
      and app_private.experience_state(m) in ('CONFIRMED','WAITING_TERMS','PAYMENT_PENDING','APPROVAL_PENDING','OFFERED')) then
    raise exception '개별 신청이 진행 중이에요. 기존 참가 상태를 먼저 확인해 주세요.';
  end if;
  if action='share' then
    insert into app_private.friend_group_programs(room,cohort,version,proposed_by) values(gid,cid,c.version,who) on conflict do nothing;
  elsif action='select' then
    if not exists(select 1 from app_private.friend_group_programs where (room,cohort,version)=(gid,cid,c.version)) then
      raise exception '공유된 활동을 먼저 확인해 주세요.'; end if;
    insert into app_private.friend_group_program_selections(room,cohort,version,uid) values(gid,cid,c.version,who)
      on conflict(cohort,version,uid) do update set room=excluded.room;
  elsif action='unselect' then
    delete from app_private.friend_group_program_selections where (room,cohort,version,uid)=(gid,cid,c.version,who);
  else raise exception '프로그램 요청을 확인해 주세요.';
  end if;
  return 'true';
end $$;

alter function app_private.v82_people_scope(uuid,uuid,text,uuid) rename to v82_people_scope_before_friend_groups;
create function app_private.v82_people_scope(viewer uuid,target uuid,scope text,sid uuid) returns boolean
language sql stable set search_path='' as $$
  select case when scope='friend_group' then app_private.friend_pair_contact(viewer,target,sid)
    and app_private.friend_group_receive(target)
    else app_private.v82_people_scope_before_friend_groups(viewer,target,scope,sid) end
$$;

create function app_private.friend_program_invite_points() returns trigger
language plpgsql set search_path='' as $$
begin
  if (select count(*) from app_private.joint_experience_requests
    where sender=new.sender and discovery_scope='friend_group'
      and created_at>=app_private.clock()-interval '1 day')>3 then
    raise exception '오늘 보낼 수 있는 제안 한도에 도달했어요.'; end if;
  perform app_private.friend_points_record(new.sender,'program','program:'||new.id,new.id,new.discovery_context,new.recipient);
  return new;
end $$;
-- AFTER INSERT keeps conflict retries from charging.
create trigger friend_program_invite_points after insert on app_private.joint_experience_requests
  for each row when (new.discovery_scope='friend_group') execute function app_private.friend_program_invite_points();

create function app_private.friend_program_attendance_points() returns trigger
language plpgsql set search_path='' as $$
declare gid uuid;
begin
  select f.room into gid from app_private.experience_sessions s
    join app_private.experience_cohorts c on c.id=s.cohort
    join app_private.experience_members m on (m.cohort,m.uid)=(c.id,new.uid) and m.state='CONFIRMED' and m.agreed=c.version
    join app_private.friend_group_program_selections f on (f.cohort,f.version,f.uid)=(c.id,c.version,new.uid)
    where s.id=new.session and s.starts_at<=app_private.clock();
  if found and app_private.active(new.uid) then
    perform app_private.friend_points_record(new.uid,'attended','attended:'||new.session,new.session,gid);
  end if;
  return new;
end $$;
create trigger friend_program_attendance_points after insert or update of source on app_private.experience_attendance
  for each row when (new.source='HOST') execute function app_private.friend_program_attendance_points();

revoke all on function app_private.friend_activity_visible(app_private.friend_group_activities,uuid),
  app_private.friend_activity_view(app_private.friend_group_activities,uuid),
  app_private.v7_booking_overlaps(uuid,timestamptz,timestamptz,uuid),
  app_private.v82_people_scope(uuid,uuid,text,uuid),app_private.friend_program_invite_points(),
  app_private.friend_program_attendance_points(),public.friend_activity(text,jsonb),public.friend_program(text,jsonb)
  from public,anon,authenticated;
grant execute on function public.friend_activity(text,jsonb),public.friend_program(text,jsonb) to authenticated;

-- Operational aggregate. Use only completed, provider-recorded program attendance.
create function app_private.friend_group_repeat_30d(cohort_from timestamptz,cohort_until timestamptz) returns jsonb
language sql stable set search_path='' as $$
  with hosted as materialized (
    select a.session,a.uid,s.starts_at,s.ends_at,c.program,c.kind,p.activity,f.room
    from app_private.experience_sessions s
    join app_private.experience_attendance a on a.session=s.id and a.source='HOST'
    join app_private.experience_cohorts c on c.id=s.cohort and c.status in ('CLOSED','COMPLETED','RECRUITING')
    join app_private.experience_programs p on p.id=c.program and not p.fixture
    left join app_private.friend_group_program_selections f on (f.cohort,f.version,f.uid)=(c.id,c.version,a.uid)
    where s.ends_at>=cohort_from and s.ends_at<cohort_until+interval '30 days' and s.ends_at<=app_private.clock()
      and a.recorded_by is distinct from a.uid and a.recorded_by is not null
      and exists(select 1 from public.identity_verifications v where v.user_id=a.uid and v.provider<>'mock')
  ), first_session as (
    select distinct on (h.uid) h.*
    from hosted h
    where h.ends_at<cohort_until and h.ends_at<=app_private.clock()-interval '30 days'
      and exists(select 1 from hosted p where p.session=h.session and p.uid<>h.uid)
    order by h.uid,h.ends_at,h.session
  ), repeated as (
    select s.uid,
      bool_or(s.room=p.room and s.room=n.room and n.room=q.room) same_group,
      bool_or(s.room<>p.room and n.room<>q.room) cross_group,
      bool_or(s.program=n.program and n.kind='SEASON') recurring_program,
      bool_or(s.activity<>n.activity) different_activity
    from first_session s
    join hosted p on p.session=s.session and p.uid<>s.uid
    join hosted n on n.uid=s.uid and n.starts_at>s.ends_at and n.ends_at<=s.ends_at+interval '30 days'
    join hosted q on q.session=n.session and q.uid=p.uid
    group by s.uid
  ), counts as (
    select (select count(*) from first_session) eligible,count(*) returning_count,
      count(*) filter(where same_group) same_group,count(*) filter(where cross_group) cross_group,
      count(*) filter(where recurring_program) recurring_program,count(*) filter(where different_activity) different_activity
    from repeated
  )
  select jsonb_build_object('eligible',eligible,'returning',returning_count,'share',round(returning_count::numeric/nullif(eligible,0),4),
    'sameGroup',same_group,'crossGroup',cross_group,'recurringProgram',recurring_program,'differentActivity',different_activity)
  from counts
$$;
revoke all on function app_private.friend_group_repeat_30d(timestamptz,timestamptz) from public,anon,authenticated;

