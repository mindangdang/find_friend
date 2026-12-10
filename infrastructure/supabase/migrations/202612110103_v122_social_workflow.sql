-- Record bilateral acceptance independently of whether the private chat remains open.
alter table app_private.activity_introductions add column matched boolean not null default false;
update app_private.activity_introductions i set matched=true
where i.state='ACCEPTED' or (i.state='WITHDRAWN' and exists (
  select 1 from app_private.activity_conversation_posts p
  where (p.scope,p.context_id)=('private',i.id) and p.author in (i.sender,i.recipient)
));

create function app_private.remember_activity_match() returns trigger
language plpgsql set search_path='' as $$
begin
  if tg_op='INSERT' then
    new.matched:=new.state='ACCEPTED';
  else
    new.matched:=old.matched or new.state='ACCEPTED';
  end if;
  return new;
end $$;

create trigger remember_activity_match before insert or update of state,matched
  on app_private.activity_introductions for each row execute function app_private.remember_activity_match();

create function app_private.social_profile_photo(who uuid,object_name text) returns text
language sql stable set search_path='' as $$
  select case when who=auth.uid() and object_name is not null
    and (public.can_read_friend_group_photo(object_name) or public.can_read_experience_photo(object_name)
      or public.pilot_profile_photo_readable(object_name))
    then object_name end
$$;

create function app_private.social_match_photo(i app_private.activity_introductions,who uuid,p public.profiles) returns text
language sql stable set search_path='' as $$
  select case i.scope
    when 'friend_group' then case when who=auth.uid() and public.can_read_friend_group_photo(p.photo_path)
      and exists(select 1 from app_private.friend_group_queue q join app_private.friend_group_matches m on m.id=q.match
        where q.uid=p.user_id and q.state='ACTIVE' and q.share_photo and m.room=i.context_id
          and app_private.friend_room_pair(who,p.user_id,m.room)) then p.photo_path end
    when 'program' then case when who=auth.uid() and public.can_read_experience_photo(p.photo_path)
      and app_private.experience_preview(i.context_id,who,p.user_id) then p.photo_path end
    when 'community' then case when app_private.activity_person_visible(who,p.user_id,i.scope,i.context_id)
      then app_private.social_profile_photo(who,p.photo_path) end
    when 'recall' then app_private.social_profile_photo(who,p.photo_path)
  end
$$;

create function app_private.matched_friend_visible(i app_private.activity_introductions,who uuid) returns boolean
language plpgsql stable set search_path='' as $$
begin
  if not i.matched or i.state not in ('ACCEPTED','WITHDRAWN') then return false; end if;
  -- Apply the established matched relationship disclosure gate even after chat closure.
  -- This copy never alters the row or grants access to old conversation posts.
  i.state:='ACCEPTED';
  return app_private.activity_introduction_readable(i,who);
end $$;

create function app_private.matched_joint_allowed(who uuid,peer uuid,introduction_id uuid) returns boolean
language sql stable set search_path='' as $$
  select exists(
    select 1 from app_private.activity_introductions i
    where i.id=introduction_id and i.state='ACCEPTED'
      and ((i.sender,i.recipient)=(who,peer) or (i.recipient,i.sender)=(who,peer))
      and app_private.activity_introduction_readable(i,who)
      and case when i.scope='friend_group' then app_private.friend_room_pair(who,peer,i.context_id)
        and app_private.friend_group_receive(peer)
        else app_private.activity_preference(peer) end
  )
$$;

create or replace function app_private.v82_people_scope(viewer uuid,target uuid,scope text,sid uuid) returns boolean
language sql stable set search_path='' as $$
  select case scope
    when 'matched' then app_private.matched_joint_allowed(viewer,target,sid)
    when 'friend_group' then app_private.friend_room_pair(viewer,target,sid) and app_private.friend_group_receive(target)
    else app_private.v82_people_scope_before_friend_groups(viewer,target,scope,sid) end
$$;

create or replace function app_private.activity_introduction_view(i app_private.activity_introductions,who uuid) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('id',i.id,'scope',i.scope,'context',i.context_id,'state',i.state,'incoming',who=i.recipient,
    'body',i.body,'createdAt',i.created_at,'peer',p.user_id,'nickname',p.nickname,
    'photo',case when app_private.activity_introduction_readable(i,who)
      then app_private.social_match_photo(i,who,p) end,
    'jointAllowed',app_private.matched_joint_allowed(who,p.user_id,i.id),
    'pairAllowed',i.scope='friend_group' and i.state='ACCEPTED'
      and app_private.friend_room_pair(who,p.user_id,i.context_id)
      and app_private.friend_intro_complete(who,i.context_id) and app_private.friend_group_receive(p.user_id),
    'activity',case i.scope when 'program' then (select ep.title from app_private.experience_cohorts c
      join app_private.experience_programs ep on ep.id=c.program where c.id=i.context_id)
      when 'recall' then (select ep.title from app_private.experience_sessions s
        join app_private.experience_cohorts c on c.id=s.cohort join app_private.experience_programs ep on ep.id=c.program
        where s.id=i.context_id)
      else (select g.name from public.groups g where g.id=i.context_id) end)
  from public.profiles p where who in (i.sender,i.recipient)
    and p.user_id=case when who=i.sender then i.recipient else i.sender end
$$;

create function app_private.matched_friend_list(who uuid) returns jsonb
language sql stable set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',p.user_id,'introductionId',i.id,'nickname',p.nickname,
    'photo',app_private.social_match_photo(i,who,p),'chatId',case when i.state='ACCEPTED' then i.id end,
    'jointAllowed',app_private.matched_joint_allowed(who,p.user_id,i.id)) order by p.nickname,p.user_id),'[]')
  from app_private.activity_introductions i join public.profiles p
    on p.user_id=case when who=i.sender then i.recipient else i.sender end
  where who in (i.sender,i.recipient) and i.matched and app_private.matched_friend_visible(i,who)
$$;

create function app_private.social_private_chats(who uuid) returns jsonb
language sql stable set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',i.id,'nickname',p.nickname,
    'photo',app_private.social_match_photo(i,who,p),'lastMessage',latest.body,'lastMessageAt',latest.created_at)
    order by coalesce(latest.created_at,i.created_at) desc,i.id),'[]')
  from app_private.activity_introductions i
  join public.profiles p on p.user_id=case when who=i.sender then i.recipient else i.sender end
  left join lateral (
    select m.body,m.created_at from app_private.activity_conversation_posts m
    where (m.scope,m.context_id)=('private',i.id) and m.author in (i.sender,i.recipient)
    order by m.created_at desc,m.id desc limit 1
  ) latest on true
  where who in (i.sender,i.recipient) and i.matched and i.state='ACCEPTED'
    and app_private.activity_introduction_readable(i,who)
$$;

create function app_private.social_program_notices(who uuid) returns jsonb
language sql stable set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'title',p.title,'state',membership.state,
    'announcement',case when membership.state in ('CONFIRMED','WAITING_TERMS','PAYMENT_PENDING') then c.announcement else '' end,
    'requirements',p.requirements,'nextStartsAt',upcoming.starts_at,
    'needsReconfirmation',m.state='CONFIRMED' and m.agreed is distinct from c.version)
    order by upcoming.starts_at,c.id),'[]')
  from app_private.experience_members m
  join app_private.experience_cohorts c on c.id=m.cohort
  join app_private.experience_programs p on p.id=c.program
  cross join lateral (select app_private.experience_state(m) state) membership
  join lateral (
    select s.starts_at from app_private.experience_sessions s
    where s.cohort=c.id and s.ends_at>app_private.clock() order by s.starts_at limit 1
  ) upcoming on true
  where m.uid=who and membership.state in ('OFFERED','APPROVAL_PENDING','WAITING_TERMS','PAYMENT_PENDING','CONFIRMED')
    and c.status in ('RECRUITING','CLOSED') and app_private.v82_partner_public(p.partner)
    and (not p.fixture or app_private.mock())
$$;

alter function public.activity_connections(text,jsonb) set schema app_private;
alter function app_private.activity_connections(text,jsonb) rename to activity_connections_before_workflow;
revoke all on function app_private.activity_connections_before_workflow(text,jsonb) from public,anon,authenticated;

create function public.activity_connections(action text,body jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare who uuid:=auth.uid();
begin
  if action in ('matched_friends','private_chats','program_notices') then
    if not coalesce(app_private.active(who),false) then raise exception '가입 및 인증을 완료해 주세요.'; end if;
    if body is distinct from '{}'::jsonb then raise exception '요청 내용을 확인해 주세요.'; end if;
    perform app_private.limit_action(who,'social_workflow_read',120);
    return case action when 'matched_friends' then app_private.matched_friend_list(who)
      when 'private_chats' then app_private.social_private_chats(who)
      else app_private.social_program_notices(who) end;
  end if;
  return app_private.activity_connections_before_workflow(action,body);
end $$;

revoke all on function public.activity_connections(text,jsonb) from public,anon,authenticated;
grant execute on function public.activity_connections(text,jsonb) to authenticated;
revoke all on function app_private.remember_activity_match(),app_private.social_profile_photo(uuid,text),
  app_private.social_match_photo(app_private.activity_introductions,uuid,public.profiles),
  app_private.matched_friend_visible(app_private.activity_introductions,uuid),app_private.matched_joint_allowed(uuid,uuid,uuid),
  app_private.matched_friend_list(uuid),app_private.social_private_chats(uuid),app_private.social_program_notices(uuid)
  from public,anon,authenticated;

create or replace function app_private.joint_request_view(r app_private.joint_experience_requests,who uuid) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('id',r.id,'cohort',c.id,'title',p.title,'version',r.version,'price',c.price,
    'mode',r.mode,'incoming',r.recipient=who,'peer',other.nickname,
    'photo',app_private.social_profile_photo(who,other.photo_path),'venue',p.venue,
    'startsAt',(select min(s.starts_at) from app_private.experience_sessions s where s.cohort=c.id),
    'state',case
      when r.state in ('DECLINED','WITHDRAWN') then r.state
      when c.version<>r.version or c.status in ('DRAFT','CANCELLED') then 'UNAVAILABLE'
      when r.state='PENDING' and (r.expires_at<=app_private.clock() or not app_private.joint_program_open(c)) then 'UNAVAILABLE'
      when r.state='ACCEPTED' and self.state='CONFIRMED' and other_member.state='CONFIRMED' then 'CONFIRMED'
      when r.state='ACCEPTED' and (app_private.experience_state(self) in ('REJECTED','CANCELLED','EXPIRED')
        or app_private.experience_state(other_member) in ('REJECTED','CANCELLED','EXPIRED')) then 'UNAVAILABLE'
      else r.state end)
  from app_private.experience_cohorts c join app_private.experience_programs p on p.id=c.program
  join public.profiles other on other.user_id=case when r.sender=who then r.recipient else r.sender end
  left join app_private.experience_members self on self.cohort=c.id and self.uid=who
  left join app_private.experience_members other_member on other_member.cohort=c.id and other_member.uid=other.user_id
  where who in (r.sender,r.recipient) and c.id=r.cohort and app_private.v82_partner_public(p.partner) and (not p.fixture or app_private.mock())
    and app_private.experience_pair(r.sender,r.recipient)
$$;

create or replace function public.friend_points(action text,body jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare who uuid:=auth.uid(); other uuid:=(body->>'peer')::uuid; gid uuid:=(body->>'id')::uuid;
  place text:=body->>'scope'; message text:=btrim(body->>'message'); current_intro app_private.activity_introductions; entry app_private.friend_points;
  today timestamptz:=date_trunc('day',app_private.clock() at time zone 'Asia/Seoul') at time zone 'Asia/Seoul';
  policy jsonb:=app_private.friend_point_policy();
begin
  if not app_private.active(who) then raise exception '가입 및 인증을 완료해 주세요.'; end if;
  if jsonb_typeof(body) is distinct from 'object'
    or length(body::text)>(case when action='interest' then 1400 else 400 end) then
    raise exception '포인트 요청을 확인해 주세요.'; end if;
  if action='program_cost' then
    if not app_private.v82_people_scope(who,other,'friend_group',gid) then
      raise exception '함께할 수 있는 상대를 확인해 주세요.'; end if;
    return to_jsonb(app_private.friend_program_cost(who,other,gid));
  end if;
  if action='wallet' then
    return jsonb_build_object('balance',greatest(0,app_private.friend_points_balance(who)), 'debt',greatest(0,-app_private.friend_points_balance(who)),
      'dailyCap',policy->'dailyCap','earnedToday',(select coalesce(sum(delta),0) from app_private.friend_points
        where owner=who and created_at>=today and delta>0 and reason not in ('welcome','return')),
      'cost',jsonb_build_object('interest',-(policy->'delta'->>'interest')::int,'pair',-(policy->'delta'->>'pair')::int,
        'program',-(policy->'delta'->>'program')::int,'recall',-(policy->'delta'->>'recall')::int),
      'entries',coalesce((select jsonb_agg(jsonb_build_object('id',x.id,'delta',x.delta,'reason',x.reason,'at',x.created_at)
        order by x.created_at desc,x.id desc) from (select * from app_private.friend_points
          where owner=who order by created_at desc,id desc limit 20) x),'[]'));
  end if;
  perform app_private.lock_state();
  perform app_private.limit_action(who,'friend_point_write',30);
  if action='revoke_reward' and app_private.is_admin(who) then
    select * into entry from app_private.friend_points where id=gid and delta>0 and reversed is null;
    if not found or length(coalesce(btrim(body->>'note'),'')) not between 5 and 240 or not exists(
      select 1 from public.reports r left join public.messages m on m.id=r.target_message
      where r.id=($2->>'report')::uuid and r.status='RESOLVED'
        and (r.target_user=entry.owner or (m.author=entry.owner and m.id=entry.reference))
    ) then raise exception '위반 확인 기록, 보상 거래와 조정 사유를 확인해 주세요.'; end if;
    insert into app_private.friend_points(owner,reason,delta,reference,room,dedupe,policy,reversed,adjusted_by,moderation_report,adjustment_note)
      values(entry.owner,'revoke_reward',-entry.delta,entry.reference,entry.room,'revoke:'||entry.id,
        (policy->>'version')::int,entry.id,who,(body->>'report')::uuid,btrim(body->>'note'))
      on conflict(owner,dedupe) do nothing;
    return 'true';
  end if;
  if action='return' and app_private.is_admin(who) then
    select * into entry from app_private.friend_points where id=gid and delta<0;
    if not found then raise exception '반환할 사용 기록을 확인해 주세요.'; end if;
    if exists(select 1 from app_private.friend_points where reversed=entry.id) then return 'true'; end if;
    if entry.reason in ('interest','recall') then
      update app_private.activity_introductions set state='WITHDRAWN' where id=entry.reference and state='PENDING';
      if not found then raise exception '아직 응답하지 않은 무효 요청만 반환할 수 있어요.'; end if;
    elsif entry.reason='pair' then
      update app_private.friend_group_activities set state='CANCELLED' where id=entry.reference and state='VOTING';
      if not found then raise exception '아직 확정되지 않은 무효 제안만 반환할 수 있어요.'; end if;
    elsif entry.reason='program' then
      update app_private.joint_experience_requests set state='WITHDRAWN' where id=entry.reference and state='PENDING';
      if not found then raise exception '아직 응답하지 않은 무효 제안만 반환할 수 있어요.'; end if;
    end if;
    insert into app_private.friend_points(owner,reason,delta,reference,room,dedupe,policy,reversed,adjusted_by)
      values(entry.owner,'return',-entry.delta,entry.reference,entry.room,'return:'||entry.id,entry.policy,entry.id,who)
      on conflict(owner,dedupe) do nothing;
    return 'true';
  end if;
  if action is distinct from 'interest' or not coalesce(case place
    when 'friend_group' then app_private.v82_people_scope(who,other,'friend_group',gid)
    when 'recall' then app_private.friend_recall_pair(gid,who,other)
      and app_private.activity_preference(other)
    end,false) then raise exception '현재 이 사람에게 관심을 보낼 수 없어요.'; end if;
  if body ? 'message' and (jsonb_typeof(body->'message')<>'string' or length(message) not between 1 and 160) then
    raise exception '호감 메시지를 1~160자로 입력해 주세요.'; end if;
  select * into current_intro from app_private.activity_introductions i
    where least(i.sender,i.recipient)=least(who,other) and greatest(i.sender,i.recipient)=greatest(who,other);
  if found then
    if current_intro.sender=who and current_intro.context_id=gid and current_intro.scope=place
      and current_intro.state in ('PENDING','ACCEPTED') then return 'true'; end if;
    raise exception '이미 주고받은 요청이 있어요. 대화에서 상태를 확인해 주세요.';
  end if;
  if (select count(*) from app_private.activity_introductions where sender=who and created_at>=today)>=3
    or (select count(*) from app_private.activity_introductions where recipient=other and created_at>=today)>=5 then
    raise exception '오늘 보낼 수 있는 요청 한도에 도달했어요.'; end if;
  if (select count(*) from app_private.activity_introductions where sender=who and state='PENDING'
    and created_at>=app_private.clock()-interval '7 days')>=5 then
    raise exception '응답을 기다리는 요청을 먼저 확인해 주세요.'; end if;
  insert into app_private.activity_introductions(sender,recipient,scope,context_id,body,created_at)
    values(who,other,place,gid,coalesce(message,'다음 활동을 함께하고 싶어요.'),app_private.clock()) returning * into current_intro;
  perform app_private.friend_points_record(who,case when place='recall' then 'recall' else 'interest' end,
    'intro:'||current_intro.id,current_intro.id,case when place='friend_group' then gid end,other);
  perform app_private.notice(other,'함께 활동하고 싶다는 요청이 왔어요','받은 요청은 소셜링에서 확인할 수 있어요.','/social?section=requests');
  return 'true';
end $$;
