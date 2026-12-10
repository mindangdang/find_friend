-- Existing rooms and pending offers keep their original terms.
alter table app_private.friend_group_matches
  add column activation_v113 boolean not null default false,
  add column created_at timestamptz not null default app_private.clock(),
  add column replacements smallint not null default 0 check(replacements between 0 and 2);
alter table app_private.friend_group_queue
  add column disclosure_at timestamptz,
  add column respond_by timestamptz,
  add column reminder_at timestamptz;

create function app_private.friend_match_profile(who uuid) returns boolean
language sql stable set search_path='' as $$
  select app_private.active(who) and exists(
    select 1 from public.profiles p join public.user_locations l using(user_id)
    where p.user_id=who and p.photo_path is not null
      and (p.photo_path like 'fixture:%' and app_private.mock() or exists(
        select 1 from storage.objects o where o.bucket_id='profile-photos' and o.name=p.photo_path))
      and p.gender not in ('','미공개') and p.region ~ '^[가-힣]{1,12}[구동읍면시군]$'
  )
$$;

create function app_private.friend_match_eligible(q app_private.friend_group_queue) returns boolean
language sql stable set search_path='' as $$
  select q.disclosure_at is not null and q.share_basics and q.share_photo
    and app_private.friend_match_profile(q.uid)
$$;

create function app_private.friend_match_common(roster uuid[]) returns text[]
language sql stable set search_path='' as $$
  select array(select slot from app_private.friend_group_queue q cross join lateral unnest(q.schedule) s(slot)
    where q.uid=any(roster) group by slot having count(distinct q.uid)=cardinality(roster) order by slot)
$$;

create function app_private.friend_intro_complete(who uuid,gid uuid) returns boolean
language sql stable set search_path='' as $$
  select not exists(select 1 from app_private.friend_group_matches m where m.room=gid and m.activation_v113)
    or exists(select 1 from app_private.friend_group_queue q join app_private.friend_group_matches m on m.id=q.match
      where q.uid=who and q.state='ACTIVE' and m.room=gid and app_private.friend_match_eligible(q)
      and not exists(select 1 from app_private.friend_group_queue peer where peer.match=m.id and peer.state='ACTIVE'
        and not peer.uid=any(q.intro_seen) and app_private.friend_match_eligible(peer)
        and app_private.friend_room_pair(who,peer.uid,gid)))
$$;

-- Disclosure withdrawal closes the group relationship scope. In a separately
-- accepted personal conversation, either participant can still withdraw or block.
create or replace function app_private.activity_introduction_readable(i app_private.activity_introductions,who uuid) returns boolean
language sql stable set search_path='' as $$
  select case i.scope
    when 'friend_group' then who in (i.sender,i.recipient) and case
      when i.state='ACCEPTED' then app_private.active(i.sender) and app_private.active(i.recipient)
        and not app_private.discovery_blocked(i.sender,i.recipient)
      else app_private.friend_room_pair(i.sender,i.recipient,i.context_id)
        and app_private.friend_group_receive(i.recipient) end
    when 'recall' then who in (i.sender,i.recipient)
      and app_private.friend_recall_pair(i.context_id,i.sender,i.recipient)
      and (i.state='ACCEPTED' or app_private.activity_preference(i.recipient))
    else app_private.activity_introduction_readable_before_friend_groups(i,who) end
$$;

alter function app_private.friend_match_ready(uuid) rename to friend_match_ready_legacy;
create function app_private.friend_match_ready(mid uuid) returns void
language plpgsql set search_path='' as $$
declare offer app_private.friend_group_matches; roster uuid[]; accepted int; missing int; common_slots text[];
  gid uuid; person uuid; candidate uuid; deadline timestamptz; t timestamptz:=app_private.clock();
begin
  select * into offer from app_private.friend_group_matches where id=mid and state='PROPOSED';
  if not found then return; end if;
  if not offer.activation_v113 then perform app_private.friend_match_ready_legacy(mid); return; end if;

  for person in update app_private.friend_group_queue q set state='IDLE',match=null
    where q.match=mid and q.state='PROPOSED' and q.respond_by<=t returning q.uid loop
    perform app_private.event(person,'friend_group_offer_expired',mid);
  end loop;
  for person in update app_private.friend_group_queue q set state='IDLE',match=null
    where q.match=mid and not app_private.friend_match_eligible(q) returning q.uid loop
    perform app_private.event(person,'friend_group_ineligible',mid);
  end loop;
  select coalesce(array_agg(q.uid order by q.uid),'{}'),count(*) filter(where q.state='ACCEPTED') into roster,accepted
    from app_private.friend_group_queue q where q.match=mid;
  common_slots:=app_private.friend_match_common(roster);
  if cardinality(roster)>0 and cardinality(common_slots)>0 and not exists(
    select 1 from app_private.friend_group_queue a join public.user_locations al on al.user_id=a.uid
    join app_private.friend_group_queue b on a.uid<b.uid join public.user_locations bl on bl.user_id=b.uid
    where a.uid=any(roster) and b.uid=any(roster) and app_private.friend_match_fit(a,b,app_private.age(a.uid),app_private.age(b.uid),
      extensions.st_distance(al.point,bl.point)/1000,0,al.region=bl.region) is null
  ) then
    if accepted=4 and cardinality(roster)=4 then
      insert into public.groups(name,description,status,created_at,activated_at)
        values('내 친구 그룹','생활권과 가능한 시간대를 바탕으로 만난 친구들','ACTIVE',t,t) returning id into gid;
      insert into public.group_members(group_id,user_id,joined_at) select gid,uid,t from unnest(roster) as u(uid);
      update app_private.friend_group_queue set state='ACTIVE',intro_seen='{}' where match=mid;
      update app_private.friend_group_matches set room=gid,state='ACTIVE' where id=mid;
      foreach person in array roster loop
        perform app_private.notice(person,'친구 그룹이 열렸어요','멤버 세 명의 소개를 확인하고 첫 만남을 정해요.','/group/'||gid);
        perform app_private.event(person,'friend_group_active',gid);
      end loop;
      return;
    end if;
    missing:=4-cardinality(roster);
    if missing=0 then return; end if;
    if missing<=2-offer.replacements and t<offer.created_at+interval '48 hours' then
      while cardinality(roster)<4 loop
        select q.uid into candidate
        from app_private.friend_group_queue q join public.user_locations l on l.user_id=q.uid
        cross join lateral (
          select count(fit) viable,min(fit)*.50+avg(fit)*.45-coalesce(stddev_pop(fit),0)*.05 score
          from (select app_private.friend_match_fit(a,q,app_private.age(a.uid),app_private.age(q.uid),
            extensions.st_distance(al.point,l.point)/1000,
            (select count(*)::int from unnest(app_private.friend_match_interests(a)) i where i=any(app_private.friend_match_interests(q))),
            al.region=l.region) fit
            from app_private.friend_group_queue a join public.user_locations al on al.user_id=a.uid
            where a.uid=any(roster)) fits
        ) scores
        where q.state='WAITING' and q.schedule && common_slots and app_private.friend_match_eligible(q)
          and scores.viable=cardinality(roster)
          and not exists(select 1 from app_private.friend_group_offers f where (f.match,f.uid)=(mid,q.uid))
        order by scores.score desc,q.joined_at,q.uid limit 1;
        if candidate is null then exit; end if;
        roster:=array_append(roster,candidate);
        common_slots:=app_private.friend_match_common(roster);
      end loop;
      if cardinality(roster)=4 then
        deadline:=least(t+interval '24 hours',offer.created_at+interval '48 hours');
        update app_private.friend_group_matches set replacements=replacements+missing,expires_at=deadline where id=mid;
        for person in select q.uid from app_private.friend_group_queue q where q.state='WAITING' and q.uid=any(roster) loop
          update app_private.friend_group_queue set state='PROPOSED',match=mid,respond_by=deadline,reminder_at=null where uid=person;
          insert into app_private.friend_group_offers values(mid,person);
          perform app_private.notice(person,'새 친구 그룹 제안','내 그룹에서 참가 여부를 알려 주세요.','/my-group');
          perform app_private.event(person,'friend_group_proposed',mid);
        end loop;
        for person in select q.uid from app_private.friend_group_queue q where q.match=mid loop
          perform app_private.notice(person,'그룹 후보 구성이 바뀌었어요','수락 상태는 유지돼요. 내 그룹에서 상태 확인과 수락 철회가 가능해요.','/my-group');
        end loop;
        perform app_private.event(null,'friend_group_replaced',mid);
        return;
      end if;
      -- Keep existing acceptances while the queue is searched until the next deadline.
      if t<offer.expires_at then return; end if;
      if offer.expires_at<offer.created_at+interval '48 hours' then
        update app_private.friend_group_matches set expires_at=offer.created_at+interval '48 hours' where id=mid;
        return;
      end if;
    end if;
  end if;

  update app_private.friend_group_matches set state='CLOSED',expires_at=t where id=mid;
  for person in select q.uid from app_private.friend_group_queue q where q.match=mid loop
    perform app_private.notice(person,'친구 그룹 제안이 종료됐어요','내 그룹에서 새로운 매칭 대기 상태를 확인해 주세요.','/my-group');
  end loop;
  update app_private.friend_group_queue q set state=case when q.state='ACCEPTED' then 'WAITING' else 'IDLE' end,match=null
    where q.match=mid;
end $$;

create or replace function public.can_read_group_chat(gid uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select app_private.active(auth.uid()) and app_private.member(auth.uid(),gid)
    and exists(select 1 from public.groups where id=gid and activated_at is not null)
    and app_private.friend_intro_complete(auth.uid(),gid)
$$;

create or replace function public.can_read_friend_group_photo(object_name text) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select 1 from app_private.friend_group_queue q
    join public.profiles p on p.user_id=q.uid and p.photo_path=object_name
    join app_private.friend_group_matches m on m.id=q.match
    where q.state='ACTIVE' and q.share_photo and app_private.friend_room_pair(auth.uid(),q.uid,m.room)
      and (not m.activation_v113 or exists(select 1 from app_private.friend_group_queue own
        where own.uid=auth.uid() and own.match=m.id and own.state='ACTIVE' and app_private.friend_match_eligible(own)
          and app_private.friend_match_eligible(q))))
$$;

alter function app_private.groups_action(uuid,text,jsonb) rename to groups_action_before_friend_intro;
create function app_private.groups_action(uid uuid,action text,body jsonb) returns jsonb
language plpgsql set search_path='' as $$
declare gid uuid:=(body->>'groupId')::uuid;
begin
  -- app_command already holds the shared state gate and the group lock.
  if action='send_message' and not app_private.friend_intro_complete(uid,gid) then
    raise exception '멤버 소개를 모두 확인하면 채팅에 참여할 수 있어요.';
  end if;
  return app_private.groups_action_before_friend_intro(uid,action,body);
end $$;

alter function app_private.group_card(uuid,uuid) rename to group_card_before_friend_intro;
create function app_private.group_card(uid uuid,gid uuid) returns jsonb
language sql stable set search_path='' as $$
  select app_private.group_card_before_friend_intro(uid,gid)||case when app_private.friend_intro_complete(uid,gid)
    then '{}'::jsonb else '{"canChat":false,"introRequired":true,"unread":0,"members":[]}'::jsonb end
$$;

alter function app_private.friend_group_status(uuid) rename to friend_group_status_before_activation;
create function app_private.friend_group_status(who uuid) returns jsonb
language sql stable set search_path='' as $$
  select data.value||jsonb_build_object(
    'introRequired',gate.required,
    'v113',coalesce(m.activation_v113,false),'replacements',coalesce(m.replacements,0),
    'profileReady',app_private.friend_match_profile(who),'needsConsent',coalesce(q.state='WAITING' and q.disclosure_at is null,false),
    'offered',case when m.activation_v113 then 4 else (select count(*) from app_private.friend_group_offers f where f.match=m.id) end,
    'expiresAt',case when m.state='PROPOSED' then
      case when m.activation_v113 and q.state='PROPOSED' then q.respond_by else m.expires_at end end)
    ||case when m.activation_v113 then jsonb_build_object('intro',coalesce((select jsonb_agg(card order by card->>'id')
      from jsonb_array_elements(data.value->'intro') v(card) join app_private.friend_group_queue peer on peer.uid=(card->>'id')::uuid
      where app_private.friend_match_eligible(q) and app_private.friend_match_eligible(peer)),'[]'::jsonb)) else '{}'::jsonb end
    ||case when gate.required then '{"members":[],"lastMessageAt":null}'::jsonb else '{}'::jsonb end
  from (values(who)) requested(id) left join app_private.friend_group_queue q on q.uid=requested.id
  left join app_private.friend_group_matches m on m.id=q.match
  cross join lateral (select app_private.friend_group_status_before_activation(who) value) data
  cross join lateral (select coalesce(m.activation_v113 and m.room is not null
    and not app_private.friend_intro_complete(who,m.room),false) required) gate
$$;

revoke all on function app_private.friend_match_profile(uuid),app_private.friend_match_eligible(app_private.friend_group_queue),
  app_private.friend_match_common(uuid[]),app_private.friend_intro_complete(uuid,uuid),app_private.friend_match_ready(uuid),
  app_private.groups_action(uuid,text,jsonb),app_private.group_card(uuid,uuid),app_private.friend_group_status(uuid)
  from public,anon,authenticated;

create unique index friend_group_unique_visit on public.audit_logs(actor,event,entity) where
  event in ('friend_group_chat_entered','friend_group_first_activity_seen');

create or replace function public.friend_group(action text,body jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare who uuid:=auth.uid(); entry app_private.friend_group_queue; item app_private.friend_group_matches;
  peer uuid; next_peer uuid; match_interests text[];
begin
  if not app_private.active(who) then raise exception '가입 및 인증을 완료해 주세요.'; end if;
  if jsonb_typeof(body) is distinct from 'object' or length(body::text)>1800 then raise exception '그룹 조건을 확인해 주세요.'; end if;
  if action='status' then return app_private.friend_group_status(who); end if;
  if action in ('chat_entered','first_activity_seen') then
    if exists(select 1 from app_private.friend_group_matches m where m.room=(body->>'id')::uuid and m.activation_v113)
      and public.can_read_group_chat((body->>'id')::uuid) and (action='chat_entered' or exists(
        select 1 from public.audit_logs l where l.entity=(body->>'id')::uuid and l.event='friend_group_first_activity_recommended')) then
      insert into public.audit_logs(actor,event,entity,created_at)
        values(who,'friend_group_'||action,(body->>'id')::uuid,app_private.clock()) on conflict do nothing;
      return 'true'::jsonb;
    end if;
    return 'false'::jsonb;
  end if;
  perform app_private.lock_state();
  perform app_private.limit_action(who,'friend_group_write',60);
  select * into entry from app_private.friend_group_queue where uid=who;
  if entry.match is not null then
    select * into item from app_private.friend_group_matches where id=entry.match;
    if item.state='PROPOSED' and (item.expires_at<=app_private.clock()
      or item.activation_v113 and entry.state='PROPOSED' and entry.respond_by<=app_private.clock()) then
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
      if body->'shareBasics' is distinct from 'true'::jsonb or body->'sharePhoto' is distinct from 'true'::jsonb
        or body->'disclosureConsent' is distinct from 'true'::jsonb or not app_private.friend_match_profile(who) then
        raise exception '인증된 프로필 사진과 기본 정보를 확인하고 그룹원 공개에 동의해 주세요.';
      end if;
      if body ? 'interests' then
        if jsonb_typeof(body->'interests') is distinct from 'array' or jsonb_array_length(body->'interests')>10 then
          raise exception '매칭 관심사를 확인해 주세요.'; end if;
        match_interests:=array(select distinct value from jsonb_array_elements_text(body->'interests') order by value);
        if exists(select 1 from unnest(match_interests) v(id) where not exists(select 1 from public.interests i where i.id=v.id)) then
          raise exception '매칭 관심사를 확인해 주세요.'; end if;
      end if;
      insert into app_private.friend_group_queue(uid,state,min_age,max_age,km,schedule,occupation,purpose,budget,share_basics,share_photo,receive,interests,disclosure_at)
        values(who,'WAITING',(body->>'minAge')::int,(body->>'maxAge')::int,(body->>'km')::int,
          array(select distinct jsonb_array_elements_text(body->'schedule')),body->>'occupation',body->>'purpose',(body->>'budget')::int,
          (body->>'shareBasics')::boolean,(body->>'sharePhoto')::boolean,(body->>'receive')::boolean,match_interests,app_private.clock())
        on conflict(uid) do update set state='WAITING',min_age=excluded.min_age,max_age=excluded.max_age,km=excluded.km,
          schedule=excluded.schedule,occupation=excluded.occupation,purpose=excluded.purpose,budget=excluded.budget,
          share_basics=excluded.share_basics,share_photo=excluded.share_photo,receive=excluded.receive,interests=coalesce(excluded.interests,friend_group_queue.interests),
          disclosure_at=excluded.disclosure_at,
          joined_at=case when friend_group_queue.state='WAITING' then friend_group_queue.joined_at else app_private.clock() end;
      if entry.state is distinct from 'WAITING' then perform app_private.event(who,'friend_group_queued'); end if;
    when 'cancel' then
      update app_private.friend_group_queue set state='IDLE' where uid=who and state='WAITING';
    when 'accept', 'decline' then
      if entry.state in ('PROPOSED','ACCEPTED') and item.state='PROPOSED' and item.id=(body->>'id')::uuid then
        if action='accept' then
          if item.activation_v113 and not app_private.friend_match_eligible(entry) then
            raise exception '공개 동의와 프로필 정보를 다시 확인해 주세요.';
          end if;
          if entry.state='PROPOSED' then
            update app_private.friend_group_queue set state='ACCEPTED' where uid=who;
            perform app_private.event(who,'friend_group_accepted',item.id);
          end if;
        else
          update app_private.friend_group_queue set state='IDLE',match=null where uid=who;
          perform app_private.event(who,'friend_group_declined',item.id);
        end if;
        perform app_private.friend_match_ready(item.id);
      end if;
    when 'review' then
      if entry.state='ACTIVE' and item.room=(body->>'id')::uuid then
        peer:=(body->>'peer')::uuid;
        if not app_private.friend_room_pair(who,peer,item.room) then raise exception '볼 수 없는 소개 카드예요.'; end if;
        if item.activation_v113 and not peer=any(entry.intro_seen) then
          select q.uid into next_peer from app_private.friend_group_queue q
            where q.match=item.id and q.state='ACTIVE' and not q.uid=any(entry.intro_seen)
              and app_private.friend_match_eligible(q) and app_private.friend_room_pair(who,q.uid,item.room) order by q.uid limit 1;
          if peer is distinct from next_peer or not app_private.friend_match_eligible(entry) then
            raise exception '현재 카드의 프로필을 확인해 주세요.';
          end if;
          if cardinality(entry.intro_seen)=0 then perform app_private.event(who,'friend_group_intro_started',item.room); end if;
        end if;
        update app_private.friend_group_queue set intro_seen=array_append(intro_seen,peer) where uid=who and not peer=any(intro_seen);
        if found and (item.activation_v113 and app_private.friend_intro_complete(who,item.room) or not item.activation_v113
          and not exists(select 1 from app_private.friend_group_queue q where q.match=entry.match and q.state='ACTIVE'
            and app_private.friend_room_pair(who,q.uid,item.room) and q.uid<>peer and not q.uid=any(entry.intro_seen))) then
          perform app_private.event(who,'friend_group_intro_complete',item.room);
        end if;
      end if;
    when 'privacy' then
      if jsonb_typeof(body->'shareBasics') is distinct from 'boolean' or jsonb_typeof(body->'sharePhoto') is distinct from 'boolean'
        or jsonb_typeof(body->'receive') is distinct from 'boolean' then raise exception '공개 설정을 확인해 주세요.'; end if;
      if (body->'shareBasics'='false'::jsonb or body->'sharePhoto'='false'::jsonb) and entry.disclosure_at is not null then
        if entry.state='ACTIVE' and item.activation_v113 then
          perform app_private.groups_action(who,'leave_group',jsonb_build_object('groupId',item.room));
          perform app_private.event(who,'friend_group_disclosure_withdrawn',item.room);
        elsif entry.state in ('WAITING','PROPOSED','ACCEPTED') then
          update app_private.friend_group_queue set state='IDLE',match=null where uid=who;
          if item.id is not null then perform app_private.friend_match_ready(item.id); end if;
        end if;
        update app_private.friend_group_queue set disclosure_at=null where uid=who;
      end if;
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
  created int:=0; pool uuid[];
begin
  for mid in select id from app_private.friend_group_matches where state='PROPOSED'
    and (expires_at<=app_private.clock() or activation_v113 and
      ((select count(*) from app_private.friend_group_queue q where q.match=friend_group_matches.id)<4 or exists(
        select 1 from app_private.friend_group_queue q where q.match=friend_group_matches.id and
          (q.state='PROPOSED' and q.respond_by<=app_private.clock() or not app_private.friend_match_eligible(q)))))
    order by expires_at limit 50 loop
    perform app_private.friend_match_ready(mid);
  end loop;

  for candidate in update app_private.friend_group_queue q set reminder_at=app_private.clock()
    from app_private.friend_group_matches m where q.match=m.id and m.state='PROPOSED' and m.activation_v113
      and q.state='PROPOSED' and q.reminder_at is null
      and q.respond_by between app_private.clock() and app_private.clock()+interval '3 hours' returning q.uid loop
    perform app_private.notice(candidate,'그룹 응답 마감이 가까워요','내 그룹에서 참가 여부를 알려 주세요.','/my-group');
  end loop;

  -- Bound work per run. Rotate the unserved tail into the window while prioritizing the oldest applicants.
  with waiting as materialized (
    select w.uid,w.joined_at from app_private.friend_group_queue w
    where w.state='WAITING' and app_private.friend_match_eligible(w)
  )
  select array_agg(q.uid order by q.joined_at,q.uid) into pool from (
    (select w.uid,w.joined_at from waiting w order by w.joined_at,w.uid limit 70)
    union all
    (select w.uid,w.joined_at from waiting w order by w.joined_at,w.uid limit 30 offset
      (select 70+30*(floor(extract(epoch from app_private.clock())/600)::bigint % greatest(1,ceil((count(*)-70)/30.0)::int))
        from waiting))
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
    while cardinality(picked)<4 loop
      -- Preserve a common window, prioritize the weakest new pair, then mean and dispersion.
      select e.dst into candidate from pg_temp.friend_match_edges e
        join app_private.friend_group_queue q on q.uid=e.dst and q.state='WAITING'
        where e.src=any(picked) and not e.dst=any(picked) and q.schedule && common_slots
        group by e.dst,q.joined_at having count(*)=cardinality(picked)
        order by min(e.fit)*.50+avg(e.fit)*.45-coalesce(stddev_pop(e.fit),0)*.05 desc,q.joined_at,e.dst limit 1;
      if candidate is null then exit; end if;
      select array(select unnest(common_slots) intersect select unnest(q.schedule)) into common_slots
        from app_private.friend_group_queue q where q.uid=candidate;
      picked:=array_append(picked,candidate);
    end loop;
    if cardinality(picked)<4 then continue; end if;
    insert into app_private.friend_group_matches(activation_v113) values(true) returning id into mid;
    update app_private.friend_group_queue set state='PROPOSED',match=mid,respond_by=app_private.clock()+interval '24 hours',
      reminder_at=null where uid=any(picked);
    insert into app_private.friend_group_offers select mid,uid from unnest(picked) u(uid);
    foreach candidate in array picked loop
      perform app_private.notice(candidate,'새 친구 그룹 제안','24시간 안에 참가 여부를 알려 주세요.','/my-group');
      perform app_private.event(candidate,'friend_group_proposed',mid);
    end loop;
    created:=created+1;
  end loop;
  drop table pg_temp.friend_match_edges;
  return created;
end $$;
