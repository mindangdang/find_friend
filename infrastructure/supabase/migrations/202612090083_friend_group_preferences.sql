-- A queue-specific override preserves the user's public profile.
alter table app_private.friend_group_queue add column interests text[];

create function app_private.friend_match_interests(q app_private.friend_group_queue) returns text[]
language sql stable set search_path='' as $$
  select coalesce(q.interests,array(select i.interest_id from public.user_interests i where i.user_id=q.uid order by i.interest_id))
$$;
revoke all on function app_private.friend_match_interests(app_private.friend_group_queue) from public,anon,authenticated;

create or replace function app_private.friend_group_status_before_connections(who uuid) returns jsonb
language sql stable set search_path='' as $$
  select coalesce((select jsonb_build_object('state',q.state,'offer',case when m.state='PROPOSED' then m.id end,'room',m.room,'expiresAt',case when m.state='PROPOSED' then m.expires_at end,
    'offered',(select count(*) from app_private.friend_group_offers f where f.match=m.id),
    'accepted',(select count(*) from app_private.friend_group_queue f where f.match=m.id and f.state='ACCEPTED'),
    'prefs',jsonb_build_object('minAge',q.min_age,'maxAge',q.max_age,'km',q.km,'schedule',q.schedule,'occupation',q.occupation,
      'interests',app_private.friend_match_interests(q),'purpose',q.purpose,'budget',q.budget,'shareBasics',q.share_basics,'sharePhoto',q.share_photo,'receive',q.receive),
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

create or replace function public.friend_group(action text,body jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare who uuid:=auth.uid(); entry app_private.friend_group_queue; item app_private.friend_group_matches;
  peer uuid; match_interests text[];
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
      if body ? 'interests' then
        if jsonb_typeof(body->'interests') is distinct from 'array' or jsonb_array_length(body->'interests')>10 then
          raise exception '매칭 관심사를 확인해 주세요.'; end if;
        match_interests:=array(select distinct value from jsonb_array_elements_text(body->'interests') order by value);
        if exists(select 1 from unnest(match_interests) v(id) where not exists(select 1 from public.interests i where i.id=v.id)) then
          raise exception '매칭 관심사를 확인해 주세요.'; end if;
      end if;
      insert into app_private.friend_group_queue(uid,state,min_age,max_age,km,schedule,occupation,purpose,budget,share_basics,share_photo,receive,interests)
        values(who,'WAITING',(body->>'minAge')::int,(body->>'maxAge')::int,(body->>'km')::int,
          array(select distinct jsonb_array_elements_text(body->'schedule')),body->>'occupation',body->>'purpose',(body->>'budget')::int,
          (body->>'shareBasics')::boolean,(body->>'sharePhoto')::boolean,(body->>'receive')::boolean,match_interests)
        on conflict(uid) do update set state='WAITING',min_age=excluded.min_age,max_age=excluded.max_age,km=excluded.km,
          schedule=excluded.schedule,occupation=excluded.occupation,purpose=excluded.purpose,budget=excluded.budget,
          share_basics=excluded.share_basics,share_photo=excluded.share_photo,receive=excluded.receive,interests=coalesce(excluded.interests,friend_group_queue.interests),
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

create or replace function app_private.friend_match_batch() returns int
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
  with eligible as materialized (
    select q,app_private.age(q.uid) age,app_private.friend_match_interests(q) interests
    from app_private.friend_group_queue q where q.uid=any(pool)
  ), pairs as materialized (
    select (a.q).uid as a,(b.q).uid as b,
      app_private.friend_match_fit(a.q,b.q,a.age,b.age,extensions.st_distance(la.point,lb.point)/1000,
        (select count(*)::int from unnest(a.interests) x(value) where x.value=any(b.interests)),la.region=lb.region) fit
    from eligible a join public.user_locations la on la.user_id=(a.q).uid
    join public.user_locations lb on extensions.st_dwithin(la.point,lb.point,(a.q).km*1000) and lb.user_id>(a.q).uid
    join eligible b on (b.q).uid=lb.user_id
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
