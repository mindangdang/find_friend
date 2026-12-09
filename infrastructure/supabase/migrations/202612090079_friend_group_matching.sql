-- A proposal becomes an ordinary chat group only after consent. Activity pods are independent.
create table app_private.friend_group_matches (
  id uuid primary key default gen_random_uuid(),
  room uuid unique references public.groups on delete cascade,
  state text not null default 'PROPOSED' check(state in ('PROPOSED','ACTIVE','CLOSED')),
  expires_at timestamptz not null default app_private.clock()+interval '24 hours'
);

create table app_private.friend_group_queue (
  uid uuid primary key references public.profiles on delete cascade,
  state text not null check(state in ('WAITING','PROPOSED','ACCEPTED','ACTIVE','IDLE')),
  match uuid references app_private.friend_group_matches on delete set null,
  joined_at timestamptz not null default app_private.clock(),
  min_age int not null check(min_age between 19 and 99),
  max_age int not null check(max_age between min_age and 99),
  km int not null check(km between 1 and 30),
  schedule text[] not null check(cardinality(schedule) between 1 and 5
    and schedule <@ array['WEEKDAY_MORNING','WEEKDAY_LUNCH','WEEKDAY_AFTERNOON','WEEKDAY_EVENING','WEEKEND']),
  occupation text not null check(occupation in ('student','graduate','employee','jobseeker','freelance','other')),
  purpose text not null check(purpose in ('friend','study','hobby','exercise')),
  budget int not null check(budget between 0 and 200000),
  share_basics boolean not null default false,
  share_photo boolean not null default false,
  receive boolean not null default false,
  intro_seen uuid[] not null default '{}',
  check((state in ('PROPOSED','ACCEPTED','ACTIVE'))=(match is not null))
);
create index friend_group_waiting on app_private.friend_group_queue(joined_at,uid) where state='WAITING';
create index friend_group_assignments on app_private.friend_group_queue(match) where match is not null;

-- Keep only previous offer membership for the rematch exclusion and historical provenance.
create table app_private.friend_group_offers (
  match uuid references app_private.friend_group_matches on delete cascade,
  uid uuid references public.profiles on delete cascade,
  primary key(match,uid)
);
create index friend_group_offer_user on app_private.friend_group_offers(uid,match);

alter table app_private.friend_group_matches enable row level security;
alter table app_private.friend_group_queue enable row level security;
alter table app_private.friend_group_offers enable row level security;
revoke all on app_private.friend_group_matches,app_private.friend_group_queue,app_private.friend_group_offers from public,anon,authenticated;

create function app_private.friend_match_fit(a app_private.friend_group_queue,b app_private.friend_group_queue,
  a_age int,b_age int,distance_km double precision,interest_overlap int,same_region boolean) returns numeric
language sql stable set search_path='' as $$
  select case when a.uid<>b.uid and a_age between b.min_age and b.max_age and b_age between a.min_age and a.max_age
    and (a.schedule && b.schedule) and distance_km<=least(a.km,b.km)
    and not app_private.discovery_blocked(a.uid,b.uid)
    and not exists(select 1 from app_private.friend_group_offers x
      join app_private.friend_group_offers y on y.match=x.match
      join app_private.friend_group_matches m on m.id=x.match
      where x.uid=a.uid and y.uid=b.uid and m.state='CLOSED' and m.expires_at>app_private.clock()-interval '7 days')
    then (.25*(.8*(1-distance_km/least(a.km,b.km))+.2*same_region::int)
      +.20*(.65*(1-least(abs(a_age-b_age),20)/20.0)+.35*(a.occupation=b.occupation)::int)
      +.20*least(interest_overlap/3.0,1)
      +.20*(select count(distinct slot) from unnest(a.schedule) slot where slot=any(b.schedule))/5
      +.10*(a.purpose=b.purpose)::int+.05*(1-least(abs(a.budget-b.budget),50000)/50000.0))::numeric
  end
$$;

-- Expire and resolve under the same gate used by block, account and chat mutations.
create function app_private.friend_match_ready(mid uuid) returns void
language plpgsql set search_path='' as $$
declare offer app_private.friend_group_matches; picked uuid[]; roster uuid[]; gid uuid; person uuid;
  t timestamptz:=app_private.clock();
begin
  select * into offer from app_private.friend_group_matches where id=mid and state='PROPOSED';
  if not found then return; end if;
  select coalesce(array_agg(q.uid order by q.uid) filter(where q.state='ACCEPTED' and app_private.active(q.uid)),'{}'),
    coalesce(array_agg(q.uid order by q.uid),'{}') into picked,roster
  from app_private.friend_group_queue q where q.match=mid;
  if t<offer.expires_at and cardinality(picked)<cardinality(roster) then return; end if;
  if cardinality(picked)>=4 and not exists(
    select 1 from app_private.friend_group_queue qa join public.user_locations la on la.user_id=qa.uid
    join app_private.friend_group_queue qb on qa.uid<qb.uid join public.user_locations lb on lb.user_id=qb.uid
    where qa.uid=any(picked) and qb.uid=any(picked) and app_private.friend_match_fit(qa,qb,app_private.age(qa.uid),app_private.age(qb.uid),
      extensions.st_distance(la.point,lb.point)/1000,0,la.region=lb.region) is null
  ) and (select count(*) from public.user_locations l where l.user_id=any(picked))=cardinality(picked) then
    insert into public.groups(name,description,status,created_at,activated_at)
      values('내 친구 그룹','생활권과 가능한 시간대를 바탕으로 만난 친구들','ACTIVE',t,t) returning id into gid;
    insert into public.group_members(group_id,user_id,joined_at) select gid,uid,t from unnest(picked) as u(uid);
    update app_private.friend_group_matches set room=gid,state='ACTIVE' where id=mid;
    update app_private.friend_group_queue set state='ACTIVE',intro_seen='{}' where match=mid and uid=any(picked);
    foreach person in array picked loop
      perform app_private.notice(person,'친구 그룹이 열렸어요','멤버 소개를 보고 바로 대화할 수 있어요.','/');
      perform app_private.event(person,'friend_group_active',gid);
    end loop;
  else
    update app_private.friend_group_matches set state='CLOSED' where id=mid;
  end if;
  update app_private.friend_group_queue set
    state=case when state='ACCEPTED' and app_private.active(uid) then 'WAITING' else 'IDLE' end,match=null
    where match=mid and state<>'ACTIVE';
end $$;

create function app_private.friend_match_batch() returns int
language plpgsql set search_path='' as $$
declare mid uuid; anchor uuid; candidate uuid; picked uuid[]; common_slots text[];
  created int:=0; pool uuid[]; waiting_count int;
begin
  for mid in select id from app_private.friend_group_matches where state='PROPOSED'
    and expires_at<=app_private.clock() order by expires_at limit 50 loop
    perform app_private.friend_match_ready(mid);
  end loop;

  -- Bound work per run. Rotate the unserved tail into the window while prioritizing the oldest applicants.
  select count(*) into waiting_count from app_private.friend_group_queue w where w.state='WAITING' and app_private.active(w.uid);
  select array_agg(q.uid order by q.joined_at,q.uid) into pool from (
    (select w.uid,w.joined_at from app_private.friend_group_queue w where w.state='WAITING' and app_private.active(w.uid)
      order by w.joined_at,w.uid limit 70)
    union all
    (select w.uid,w.joined_at from app_private.friend_group_queue w where w.state='WAITING' and app_private.active(w.uid)
      order by w.joined_at,w.uid limit 30 offset
      70+30*(floor(extract(epoch from app_private.clock())/600)::bigint % greatest(1,ceil((waiting_count-70)/30.0)::int)))
  ) q;
  if coalesce(cardinality(pool),0)<4 then return 0; end if;

  create temporary table pg_temp.friend_match_edges (
    src uuid, dst uuid, fit numeric not null, primary key(src,dst)
  ) on commit drop;
  with pairs as materialized (
    select a.uid as a,b.uid as b,app_private.friend_match_fit(a,b,app_private.age(a.uid),app_private.age(b.uid),
      extensions.st_distance(la.point,lb.point)/1000,(select count(*)::int from public.user_interests x
        join public.user_interests y using(interest_id) where x.user_id=a.uid and y.user_id=b.uid),la.region=lb.region) fit
    from app_private.friend_group_queue a
    join public.user_locations la on la.user_id=a.uid
    join public.user_locations lb on extensions.st_dwithin(la.point,lb.point,a.km*1000) and lb.user_id>a.uid
    join app_private.friend_group_queue b on b.uid=lb.user_id
    where a.uid=any(pool) and b.uid=any(pool)
  )
  insert into pg_temp.friend_match_edges select a,b,fit from pairs where fit is not null
    union all select b,a,fit from pairs where fit is not null;

  foreach anchor in array pool loop
    if not exists(select 1 from app_private.friend_group_queue where uid=anchor and state='WAITING') then continue; end if;
    picked:=array[anchor];
    select schedule into common_slots from app_private.friend_group_queue where uid=anchor;
    while cardinality(picked)<6 loop
      -- Preserve a common window, prioritize the weakest new pair, then mean and dispersion.
      select e.dst into candidate from pg_temp.friend_match_edges e
        join app_private.friend_group_queue q on q.uid=e.dst and q.state='WAITING'
        where e.src=any(picked) and not e.dst=any(picked) and q.schedule && common_slots
        group by e.dst,q.joined_at having count(*)=cardinality(picked)
        order by min(e.fit)*.50+avg(e.fit)*.45-coalesce(stddev_pop(e.fit),0)*.05 desc,q.joined_at,e.dst limit 1;
      if candidate is null then exit; end if;
      -- Prefer five, leaving a viable tail of four where possible. A sixth avoids stranding a single candidate.
      if cardinality(picked)=5 and (select count(*) from pg_temp.friend_match_edges e
        join app_private.friend_group_queue q on q.uid=e.dst and q.state='WAITING'
        where e.src=anchor and not e.dst=any(picked))<>1 then exit; end if;
      select array(select unnest(common_slots) intersect select unnest(q.schedule)) into common_slots
        from app_private.friend_group_queue q where q.uid=candidate;
      picked:=array_append(picked,candidate);
    end loop;
    if cardinality(picked)<4 then continue; end if;
    insert into app_private.friend_group_matches default values returning id into mid;
    update app_private.friend_group_queue set state='PROPOSED',match=mid where uid=any(picked);
    insert into app_private.friend_group_offers select mid,uid from unnest(picked) u(uid);
    foreach candidate in array picked loop
      perform app_private.notice(candidate,'새 친구 그룹 제안','24시간 안에 참가 여부를 알려 주세요.','/');
      perform app_private.event(candidate,'friend_group_proposed',mid);
    end loop;
    created:=created+1;
  end loop;
  drop table pg_temp.friend_match_edges;
  return created;
end $$;

create function app_private.friend_group_job() returns void language plpgsql set search_path='' as $$
begin
  perform app_private.lock_state();
  perform app_private.friend_match_batch();
end $$;
select cron.schedule('dongne-friend-group-match','*/10 * * * *','select app_private.friend_group_job()');

create function app_private.friend_room(uid uuid,gid uuid) returns boolean
language sql stable set search_path='' as $$
  select app_private.active(uid) and app_private.member(uid,gid) and exists(
    select 1 from app_private.friend_group_matches m where m.room=gid and m.state='ACTIVE')
$$;
create function app_private.friend_room_pair(a uuid,b uuid,gid uuid) returns boolean
language sql stable set search_path='' as $$
  select a<>b and app_private.friend_room(a,gid) and app_private.friend_room(b,gid) and not app_private.discovery_blocked(a,b)
$$;

create or replace function app_private.open_group(gid uuid) returns boolean language sql stable set search_path='' as $$
  select coalesce((select status in ('ACTIVE','MEETING_SCHEDULED','VERIFIED') and (
    (exists(select 1 from app_private.friend_group_matches m where m.room=gid and m.state='ACTIVE')
      and app_private.member_count(gid)>=2)
    or ((first_verified_at is not null or deadline>app_private.clock()) and
      app_private.member_count(gid)>=(select group_min from public.app_config)))
  from public.groups where id=gid),false)
$$;

create function app_private.bump_friend_room(gid uuid) returns void language sql set search_path='' as $$
  insert into public.chat_policy_revisions as r(viewer)
    select user_id from public.group_members where group_id=gid and left_at is null order by user_id
    on conflict(viewer) do update set revision=r.revision+1
$$;

alter function app_private.change_meeting(uuid,text,jsonb) rename to change_meeting_before_friend_groups;
create function app_private.change_meeting(uid uuid,action text,body jsonb) returns jsonb
language plpgsql set search_path='' as $$
begin
  if action='propose_meeting' and exists(select 1 from app_private.friend_group_matches where room=(body->>'groupId')::uuid)
    then raise exception '친구 그룹에서는 일정 투표로 소규모 활동을 제안해 주세요.'; end if;
  return app_private.change_meeting_before_friend_groups(uid,action,body);
end $$;
revoke all on function app_private.change_meeting(uuid,text,jsonb) from public,anon,authenticated;

alter function app_private.groups_action(uuid,text,jsonb) rename to groups_action_before_friend_matching;
create function app_private.groups_action(uid uuid,action text,body jsonb) returns jsonb
language plpgsql set search_path='' as $$
declare gid uuid:=(body->>'groupId')::uuid; result jsonb;
begin
  if not exists(select 1 from app_private.friend_group_matches where room=gid) then
    return app_private.groups_action_before_friend_matching(uid,action,body);
  end if;
  if action in ('invite','accept_invite','decline_invite') then
    raise exception '자동으로 매칭된 친구 그룹에서는 별도 멤버 초대를 받지 않아요.';
  end if;
  if action='send_message' and body->>'replyId' is not null and not exists (
    select 1 from public.messages m where m.group_id=gid and m.id=(body->>'replyId')::uuid
      and m.created_at>=app_private.group_chat_since(uid,gid)
      and (m.author is null or not app_private.discovery_blocked(uid,m.author))
  ) then raise exception '이 메시지에는 답장할 수 없어요.'; end if;
  result:=app_private.groups_action_before_friend_matching(uid,action,body);
  if action='leave_group' then
    update app_private.friend_group_queue q set state='IDLE',match=null,intro_seen='{}'
      from app_private.friend_group_matches m where m.room=gid and (q.match,q.uid)=(m.id,uid);
    if app_private.member_count(gid)=0 then
      update app_private.friend_group_matches set state='CLOSED',expires_at=app_private.clock() where room=gid;
    end if;
    perform app_private.bump_friend_room(gid);
    perform app_private.event(uid,'friend_group_left',gid);
  end if;
  return result;
end $$;

-- A separate storage gate extends photo access without widening full-profile access.
create function public.can_read_friend_group_photo(object_name text) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select 1 from app_private.friend_group_queue q
    join public.profiles p on p.user_id=q.uid and p.photo_path=object_name
    join app_private.friend_group_matches m on m.id=q.match
    where q.state='ACTIVE' and q.share_photo and app_private.friend_room_pair(auth.uid(),q.uid,m.room))
$$;
create policy friend_group_photo_read on storage.objects for select to authenticated
  using (bucket_id='profile-photos' and public.can_read_friend_group_photo(name));

create function app_private.friend_group_status(who uuid) returns jsonb
language sql stable set search_path='' as $$
  select coalesce((select jsonb_build_object('state',q.state,'offer',case when m.state='PROPOSED' then m.id end,'room',m.room,'expiresAt',case when m.state='PROPOSED' then m.expires_at end,
    'offered',(select count(*) from app_private.friend_group_offers f where f.match=m.id),
    'accepted',(select count(*) from app_private.friend_group_queue f where f.match=m.id and f.state='ACCEPTED'),
    'prefs',jsonb_build_object('minAge',q.min_age,'maxAge',q.max_age,'km',q.km,'schedule',q.schedule,'occupation',q.occupation,
      'purpose',q.purpose,'budget',q.budget,'shareBasics',q.share_basics,'sharePhoto',q.share_photo,'receive',q.receive),
    'intro',coalesce((select jsonb_agg(jsonb_build_object('id',p.user_id,
      'photo',case when peer.share_photo then p.photo_path end,
      'age',case when peer.share_basics then app_private.age(p.user_id) end,
      'gender',case when peer.share_basics then nullif(p.gender,'미공개') end,
      'region',case when peer.share_basics then substring(p.region from '^[가-힣]{1,12}[구동읍면시군]$') end,
      'occupation',case when peer.share_basics then peer.occupation end,
      'seen',p.user_id=any(q.intro_seen)) order by p.user_id)
      from app_private.friend_group_queue peer join public.profiles p on p.user_id=peer.uid
      where peer.match=m.id and peer.state='ACTIVE' and app_private.friend_room_pair(who,peer.uid,m.room)),'[]'),
    'members',coalesce((select jsonb_agg(jsonb_build_object('id',p.user_id,'name',p.nickname,'receive',peer.receive,'connected',false) order by p.nickname,p.user_id)
      from app_private.friend_group_queue peer join public.profiles p on p.user_id=peer.uid
      where peer.match=m.id and peer.state='ACTIVE' and app_private.friend_room_pair(who,peer.uid,m.room)),'[]'),
    'lastMessageAt',(select max(x.created_at) from public.messages x where x.group_id=m.room and x.kind='TEXT'
      and not app_private.discovery_blocked(who,x.author)),
    'inactive',coalesce((select coalesce(max(x.created_at),g.activated_at)<app_private.clock()-interval '7 days'
      from public.groups g left join public.messages x on x.group_id=g.id and x.kind='TEXT'
        and not app_private.discovery_blocked(who,x.author) where g.id=m.room group by g.id),false))
    from app_private.friend_group_queue q left join app_private.friend_group_matches m on m.id=q.match where q.uid=who),
    '{"state":"IDLE","offer":null,"room":null,"expiresAt":null,"offered":0,"accepted":0,"prefs":null,"intro":[],"members":[],"lastMessageAt":null,"inactive":false}')
$$;

create function public.friend_group(action text,body jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare who uuid:=auth.uid(); entry app_private.friend_group_queue; item app_private.friend_group_matches;
  peer uuid;
begin
  if not app_private.active(who) then raise exception '가입 및 인증을 완료해 주세요.'; end if;
  if jsonb_typeof(body) is distinct from 'object' or length(body::text)>1800 then raise exception '그룹 조건을 확인해 주세요.'; end if;
  if action='status' then return app_private.friend_group_status(who); end if;
  perform app_private.lock_state();
  perform app_private.limit_action(who,'friend_group_write',60);
  select * into entry from app_private.friend_group_queue where uid=who;
  if entry.match is not null then
    select * into item from app_private.friend_group_matches where id=entry.match;
    if item.state='PROPOSED' and item.expires_at<=app_private.clock() then
      perform app_private.friend_match_ready(item.id);
      select * into entry from app_private.friend_group_queue where uid=who;
      select * into item from app_private.friend_group_matches where id=entry.match;
    end if;
  end if;
  case action
    when 'join' then
      if body->'consent' is distinct from 'true'::jsonb or coalesce(entry.state,'IDLE') not in ('IDLE','WAITING')
        or not exists(select 1 from public.user_locations where user_id=who) then
        raise exception '생활권과 매칭 참여 동의를 확인해 주세요.'; end if;
      if jsonb_typeof(body->'schedule') is distinct from 'array' or jsonb_typeof(body->'shareBasics') is distinct from 'boolean'
        or jsonb_typeof(body->'sharePhoto') is distinct from 'boolean' or jsonb_typeof(body->'receive') is distinct from 'boolean' then
        raise exception '가능한 시간과 공개 설정을 확인해 주세요.'; end if;
      insert into app_private.friend_group_queue(uid,state,min_age,max_age,km,schedule,occupation,purpose,budget,share_basics,share_photo,receive)
        values(who,'WAITING',(body->>'minAge')::int,(body->>'maxAge')::int,(body->>'km')::int,
          array(select distinct jsonb_array_elements_text(body->'schedule')),body->>'occupation',body->>'purpose',(body->>'budget')::int,
          (body->>'shareBasics')::boolean,(body->>'sharePhoto')::boolean,(body->>'receive')::boolean)
        on conflict(uid) do update set state='WAITING',min_age=excluded.min_age,max_age=excluded.max_age,km=excluded.km,
          schedule=excluded.schedule,occupation=excluded.occupation,purpose=excluded.purpose,budget=excluded.budget,
          share_basics=excluded.share_basics,share_photo=excluded.share_photo,receive=excluded.receive,
          joined_at=case when friend_group_queue.state='WAITING' then friend_group_queue.joined_at else app_private.clock() end;
      if entry.state is distinct from 'WAITING' then perform app_private.event(who,'friend_group_queued'); end if;
    when 'cancel' then
      update app_private.friend_group_queue set state='IDLE' where uid=who and state='WAITING';
    when 'accept', 'decline' then
      if entry.state in ('PROPOSED','ACCEPTED') and item.state='PROPOSED' and item.id=(body->>'id')::uuid then
        if action='accept' then
          if entry.state='PROPOSED' then
            update app_private.friend_group_queue set state='ACCEPTED' where uid=who;
            perform app_private.event(who,'friend_group_accepted',item.id);
          end if;
        else
          update app_private.friend_group_queue set state='IDLE',match=null where uid=who;
        end if;
        perform app_private.friend_match_ready(item.id);
      end if;
    when 'review' then
      if entry.state='ACTIVE' and item.room=(body->>'id')::uuid then
        peer:=(body->>'peer')::uuid;
        if not app_private.friend_room_pair(who,peer,item.room) then raise exception '볼 수 없는 소개 카드예요.'; end if;
        update app_private.friend_group_queue set intro_seen=array_append(intro_seen,peer) where uid=who and not peer=any(intro_seen);
        if found and not exists(select 1 from app_private.friend_group_queue q
          where q.match=entry.match and q.state='ACTIVE' and app_private.friend_room_pair(who,q.uid,item.room)
            and q.uid<>peer and not q.uid=any(entry.intro_seen)) then perform app_private.event(who,'friend_group_intro_complete',item.room);
        end if;
      end if;
    when 'privacy' then
      if jsonb_typeof(body->'shareBasics') is distinct from 'boolean' or jsonb_typeof(body->'sharePhoto') is distinct from 'boolean'
        or jsonb_typeof(body->'receive') is distinct from 'boolean' then raise exception '공개 설정을 확인해 주세요.'; end if;
      update app_private.friend_group_queue set share_basics=(body->>'shareBasics')::boolean,
        share_photo=(body->>'sharePhoto')::boolean,receive=(body->>'receive')::boolean where uid=who;
      if item.room is not null then perform app_private.bump_friend_room(item.room); end if;
    when 'refresh' then
      if entry.state='WAITING' and app_private.mock() then
        perform app_private.limit_action(who,'friend_match_refresh',2);
        perform app_private.friend_match_batch();
      end if;
    else raise exception '그룹 요청을 확인해 주세요.';
  end case;
  return app_private.friend_group_status(who);
exception when invalid_text_representation or check_violation or not_null_violation then
  raise exception '나이, 이동 거리, 가능한 시간과 공개 설정을 확인해 주세요.';
end $$;

revoke all on function app_private.friend_match_fit(app_private.friend_group_queue,app_private.friend_group_queue,int,int,double precision,int,boolean),
  app_private.friend_match_ready(uuid),app_private.friend_match_batch(),app_private.friend_group_job(),
  app_private.friend_room(uuid,uuid),app_private.friend_room_pair(uuid,uuid,uuid),app_private.bump_friend_room(uuid),app_private.groups_action(uuid,text,jsonb),
  app_private.friend_group_status(uuid),public.friend_group(text,jsonb),public.can_read_friend_group_photo(text) from public,anon,authenticated;
grant execute on function public.friend_group(text,jsonb),public.can_read_friend_group_photo(text) to authenticated;

create function app_private.friend_group_chat_pair(viewer uuid,sender uuid,gid uuid) returns boolean
language sql stable set search_path='' as $$
  select case when sender is null or viewer=sender then true
    when exists(select 1 from app_private.friend_group_matches where room=gid)
      then not app_private.discovery_blocked(viewer,sender)
    else not app_private.pair_blocked(viewer,sender) end
$$;

create or replace function public.can_read_group_message_at(gid uuid,sender uuid,sent_at timestamptz) returns boolean
language sql stable security definer set search_path='' as $$
  select public.can_read_group_chat(gid) and sent_at>=app_private.group_chat_since(auth.uid(),gid)
    and app_private.friend_group_chat_pair(auth.uid(),sender,gid)
$$;

create or replace function public.can_read_group_message(gid uuid,sender uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select public.can_read_group_chat(gid) and app_private.friend_group_chat_pair(auth.uid(),sender,gid)
$$;

-- The existing send action emits a generic notice. Drop it for blocked V11 recipients before delivery.
create function app_private.filter_friend_chat_notice() returns trigger language plpgsql set search_path='' as $$
begin
  if new.title='새 그룹 메시지' and new.chat_author is not null and exists(
    select 1 from app_private.friend_group_matches where '/group/'||room=new.path
  ) and app_private.discovery_blocked(new.user_id,new.chat_author) then return null; end if;
  return new;
end $$;
create trigger friend_chat_notice before insert on public.notifications
  for each row when (new.chat_author is not null) execute function app_private.filter_friend_chat_notice();
revoke all on function app_private.filter_friend_chat_notice() from public,anon,authenticated;

create or replace function app_private.messages_for(uid uuid,gid uuid,before_at timestamptz,before_id uuid) returns jsonb
language sql stable set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'author',x.author,'name',p.nickname,'text',x.body,
    'activityId',x.activity_id,'replyId',reply.id,'replyText',reply.body,'kind',x.kind,'createdAt',x.created_at)
    order by x.created_at,x.id),'[]'::jsonb)
  from (select * from public.messages where group_id=gid and created_at>=app_private.group_chat_since(uid,gid)
    and app_private.friend_group_chat_pair(uid,author,gid) and (before_at is null or (created_at,id)<(before_at,before_id))
    order by created_at desc,id desc limit 60) x
  left join public.profiles p on p.user_id=x.author
  left join public.messages reply on reply.id=x.reply_id and reply.created_at>=app_private.group_chat_since(uid,gid)
    and app_private.friend_group_chat_pair(uid,reply.author,gid)
  where public.can_read_group_chat(gid)
$$;
revoke all on function app_private.friend_group_chat_pair(uuid,uuid,uuid) from public,anon,authenticated;

create or replace function app_private.group_card(uid uuid,gid uuid) returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('id',g.id,'name',g.name,'description',g.description,'creator',g.creator,
    'friendGroup',exists(select 1 from app_private.friend_group_matches f where f.room=g.id),
    'status',case when g.status not in ('DISBANDED','EXPIRED') and g.first_verified_at is null and g.deadline<=app_private.clock() then 'EXPIRED' else g.status end,
    'deadline',g.deadline,'activatedAt',g.activated_at,'canChat',app_private.open_group(gid),
    'memberCount',app_private.member_count(gid),
    'pendingCount',(select count(*) from public.group_invitations i where i.group_id=gid and i.status='PENDING'),
    'declinedCount',(select count(*) from public.group_invitations i where i.group_id=gid and i.status='DECLINED'),
    'latestMessage',(select x.body from public.messages x where x.group_id=gid and public.can_read_group_chat(gid)
      and x.created_at>=app_private.group_chat_since(uid,gid) and app_private.friend_group_chat_pair(uid,x.author,gid)
      order by x.created_at desc,x.id desc limit 1),
    'latestAt',(select x.created_at from public.messages x where x.group_id=gid and public.can_read_group_chat(gid)
      and x.created_at>=app_private.group_chat_since(uid,gid) and app_private.friend_group_chat_pair(uid,x.author,gid)
      order by x.created_at desc,x.id desc limit 1),
    'members',coalesce((select jsonb_agg(jsonb_build_object('id',p.user_id,'nickname',p.nickname) order by m.joined_at)
      from public.group_members m join public.profiles p using(user_id)
      where m.group_id=gid and m.left_at is null and app_private.journey_member_visible(uid,p.user_id,gid)),'[]'::jsonb),
    'unread',(select count(*) from public.messages x join public.group_members m on m.group_id=x.group_id and m.user_id=uid
      where x.group_id=gid and x.author is distinct from uid and app_private.friend_group_chat_pair(uid,x.author,gid) and x.created_at>coalesce(m.last_read_at,m.joined_at)))
  from public.groups g where g.id=gid and app_private.member(uid,gid)
$$;

