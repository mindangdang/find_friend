alter table app_private.friend_group_activities
  add column cost_note text not null default '' check(length(cost_note)<=120),
  add column quorum_notified boolean not null default false;

alter table app_private.friend_group_ballots
  add column absent boolean not null default false check(not (attended and absent)),
  add column peers uuid[] not null default '{}' check(cardinality(peers)<=5);

create function app_private.friend_attendance_level(a app_private.friend_group_activities,who uuid) returns text
language sql stable set search_path='' as $$
  select case when not coalesce(own.confirmed,false) then 'NONE'
    when own.absent then case when coalesce(signals.incoming,false) then 'DISPUTED' else 'ABSENT' end
    when own.attended and signals.mutual then 'PEER'
    when own.attended then case when signals.disputed then 'DISPUTED' else 'SELF' end
    when signals.incoming then 'RECEIVED' else 'NONE' end
  from (select 1) base
  left join app_private.friend_group_ballots own on (own.activity,own.uid)=(a.id,who)
  left join lateral (
    select bool_or(who=any(peer.peers) and peer.attended) incoming,
      bool_or(peer.uid=any(own.peers) and who=any(peer.peers) and peer.attended) mutual,
      bool_or(peer.uid=any(own.peers) and peer.absent) disputed
    from app_private.friend_group_ballots peer where peer.activity=a.id and peer.confirmed
      and app_private.friend_activity_visible(a,peer.uid) and app_private.friend_room_pair(who,peer.uid,a.room)
  ) signals on true
$$;
revoke all on function app_private.friend_attendance_level(app_private.friend_group_activities,uuid) from public,anon,authenticated;

create or replace function app_private.friend_activity_view(a app_private.friend_group_activities,who uuid) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('id',a.id,'title',a.title,'venue',a.venue,'budget',a.budget,'costNote',a.cost_note,
    'minutes',a.minutes,'minimum',a.minimum,'private',a.peer is not null,'mine',a.proposer=who,'state',a.state,
    'chosen',a.chosen,'options',a.options,'votes',coalesce((select jsonb_agg(tally order by idx) from (
      select v.idx,count(b.uid) tally from generate_subscripts(a.options,1) v(idx)
      left join app_private.friend_group_ballots b on b.activity=a.id and v.idx=any(b.choices)
        and app_private.friend_activity_visible(a,b.uid)
        and (b.uid=who or app_private.friend_room_pair(who,b.uid,a.room)) group by v.idx
    ) v),'[]'),
    'choices',coalesce((select b.choices from app_private.friend_group_ballots b where (b.activity,b.uid)=(a.id,who)),'{}'),
    'confirmed',coalesce((select b.confirmed from app_private.friend_group_ballots b where (b.activity,b.uid)=(a.id,who)),false),
    'confirmedCount',(select count(*) from app_private.friend_group_ballots b where b.activity=a.id and b.confirmed
      and app_private.friend_activity_visible(a,b.uid) and (b.uid=who or app_private.friend_room_pair(who,b.uid,a.room))),
    'attendance',app_private.friend_attendance_level(a,who),
    'attendancePeers',coalesce((select jsonb_agg(jsonb_build_object('id',p.user_id,'name',p.nickname,'selected',b.uid=any(own.peers))
      order by p.nickname,p.user_id)
      from app_private.friend_group_ballots own join app_private.friend_group_ballots b on b.activity=own.activity and b.confirmed
      join public.profiles p on p.user_id=b.uid
      where (own.activity,own.uid)=(a.id,who) and own.confirmed and app_private.friend_activity_visible(a,b.uid)
        and app_private.friend_room_pair(who,b.uid,a.room)), '[]'::jsonb),
    'attended',coalesce((select b.attended from app_private.friend_group_ballots b where (b.activity,b.uid)=(a.id,who)),false))
$$;
-- Return only common signals supported by at least three group members.
create function app_private.friend_activity_signals(gid uuid,who uuid) returns jsonb
language sql stable set search_path='' as $$
  with members as materialized (
    select q from app_private.friend_group_queue q join app_private.friend_group_matches m on m.id=q.match
    where m.room=gid and q.state='ACTIVE' and (q.uid=who or app_private.friend_room_pair(who,q.uid,gid))
  ), interests as (
    select i from members cross join lateral unnest(app_private.friend_match_interests(q)) i group by i having count(*)>=3
  ), slots as (
    select s from members cross join lateral unnest((q).schedule) s group by s having count(*)>=3
  ), purposes as (
    select (q).purpose p from members group by (q).purpose having count(*)>=3
  )
  select jsonb_build_object('interests',array(select i from interests order by i),'schedule',array(select s from slots order by s),
    'purposes',array(select p from purposes order by p),'lowBudget',(select count(*)>=3 from members where (q).budget<=10000))
$$;
revoke all on function app_private.friend_activity_signals(uuid,uuid) from public,anon,authenticated;

create or replace function public.friend_activity(action text,body jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare who uuid:=auth.uid(); gid uuid:=(body->>'room')::uuid; aid uuid:=(body->>'id')::uuid;
  other uuid:=(body->>'peer')::uuid; a app_private.friend_group_activities;
  selected int:=(body->>'option')::int; picks int[]; times timestamptz[]; roster uuid[]; participant uuid;
  starts timestamptz; finishes timestamptz; remaining int; was_present boolean;
begin
  if not app_private.friend_room(who,gid) then raise exception '내 친구 그룹에서 확인해 주세요.'; end if;
  if jsonb_typeof(body) is distinct from 'object' or length(body::text)>2000 then raise exception '활동 정보를 확인해 주세요.'; end if;
  if action='suggest' then return app_private.friend_activity_signals(gid,who); end if;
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
    insert into app_private.friend_group_activities(id,room,proposer,peer,title,venue,budget,minutes,minimum,options,cost_note)
      values(aid,gid,who,other,btrim(body->>'title'),btrim(body->>'venue'),(body->>'budget')::int,(body->>'minutes')::int,
        case when other is not null then 2 else (body->>'minimum')::int end,times,btrim(coalesce(body->>'costNote','')));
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
    if not a.quorum_notified and exists(
      select 1 from generate_subscripts(a.options,1) v(i)
      join app_private.friend_group_ballots b on b.activity=aid and v.i=any(b.choices)
      where a.options[v.i]>app_private.clock() and app_private.friend_activity_visible(a,b.uid)
      group by v.i having count(*)>=a.minimum and bool_or(b.uid=a.proposer)
    ) then
      update app_private.friend_group_activities set quorum_notified=true where id=aid;
      perform app_private.notice(a.proposer,'확정할 수 있는 일정이 있어요','그룹 활동에서 가능한 시간과 참여 인원을 확인해 주세요.','/my-group');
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
    select b.attended into was_present from app_private.friend_group_ballots b where (b.activity,b.uid)=(aid,who) and b.confirmed;
    if not found then raise exception '확정된 참가자만 참석을 기록할 수 있어요.'; end if;
    if body ? 'present' and jsonb_typeof(body->'present') is distinct from 'boolean' then raise exception '참석 여부를 선택해 주세요.'; end if;
    update app_private.friend_group_ballots set attended=coalesce((body->>'present')::boolean,true),
      absent=not coalesce((body->>'present')::boolean,true),
      peers=case when coalesce((body->>'present')::boolean,true) then peers else '{}' end where (activity,uid)=(aid,who);
    if not was_present and coalesce((body->>'present')::boolean,true) then
      perform app_private.event(who,'friend_group_activity_attendance_self',aid);
    end if;
  elsif action='attest' and a.state='CONFIRMED' and app_private.clock() between a.options[a.chosen]+make_interval(mins=>a.minutes)
    and a.options[a.chosen]+make_interval(mins=>a.minutes)+interval '7 days' then
    if jsonb_typeof(body->'peers') is distinct from 'array' or jsonb_array_length(body->'peers')>5 then
      raise exception '함께 참석한 사람을 확인해 주세요.'; end if;
    roster:=array(select distinct value::uuid from jsonb_array_elements_text(body->'peers'));
    if exists(select 1 from unnest(roster) p where not app_private.friend_room_pair(who,p,gid) or not exists(
      select 1 from app_private.friend_group_ballots b where (b.activity,b.uid)=(aid,p) and b.confirmed
        and app_private.friend_activity_visible(a,b.uid))) then raise exception '확정된 참가자만 확인할 수 있어요.'; end if;
    update app_private.friend_group_ballots set peers=roster where (activity,uid)=(aid,who) and confirmed and attended;
    if not found then raise exception '먼저 내 참석을 기록해 주세요.'; end if;
  elsif action='withdraw' and a.state='CONFIRMED' and a.options[a.chosen]>app_private.clock() then
    update app_private.friend_group_ballots set confirmed=false,choices='{}' where (activity,uid)=(aid,who) and confirmed;
    if not found then return 'true'; end if;
    select count(*) into remaining from app_private.friend_group_ballots b where b.activity=aid and b.confirmed
      and app_private.friend_activity_visible(a,b.uid);
    if remaining<a.minimum or who=a.proposer then
      update app_private.friend_group_activities set state='VOTING',chosen=null,quorum_notified=false where id=aid;
      update app_private.friend_group_ballots set confirmed=false where activity=aid and confirmed;
      for participant in select b.uid from app_private.friend_group_ballots b where b.activity=aid and b.uid<>who
        and a.chosen=any(b.choices) and app_private.friend_activity_visible(a,b.uid) loop
        perform app_private.notice(participant,'그룹 활동에 다시 투표해 주세요','참여 인원이 바뀌었어요. 가능한 시간을 확인해 주세요.','/my-group');
      end loop;
    else
      perform app_private.notice(a.proposer,'그룹 활동 참여 인원이 바뀌었어요','확정된 활동에서 남은 인원을 볼 수 있어요.','/my-group');
    end if;
  elsif action='cancel' and who=a.proposer and (a.state='VOTING' or
    (a.state='CONFIRMED' and a.options[a.chosen]>app_private.clock())) then
    update app_private.friend_group_activities set state='CANCELLED' where id=aid;
  else raise exception '현재 활동 상태를 다시 확인해 주세요.';
  end if;
  return 'true';
exception when invalid_text_representation or not_null_violation or check_violation or invalid_datetime_format then
  raise exception '활동 이름, 장소, 인원, 비용과 시간을 확인해 주세요.';
end $$;
