create function app_private.pair_blocked(a uuid,b uuid) returns boolean
language sql stable set search_path = '' as $$
  select exists(select 1 from public.user_blocks where (blocker,blocked) in ((a,b),(b,a)))
$$;

create function public.can_read_group_message(gid uuid, sender uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.can_read_group_chat(gid) and not app_private.pair_blocked(auth.uid(),sender)
$$;
revoke execute on function public.can_read_group_message(uuid,uuid) from public, anon;
grant execute on function public.can_read_group_message(uuid,uuid) to authenticated;
alter policy chat_read on public.messages using(public.can_read_group_message(group_id,author));

alter table public.notifications add column chat_author uuid references public.profiles on delete set null;
-- Older chat notifications did not record the sender. Hide those while retaining their records.
create function app_private.can_read_notice(uid uuid, heading text, sender uuid) returns boolean
language sql stable set search_path = '' as $$
  select case when heading='새 그룹 메시지' then sender is not null and not app_private.pair_blocked(uid,sender) else true end
$$;

create table public.chat_policy_revisions (
  viewer uuid primary key references public.private_user_data on delete cascade,
  revision bigint not null default 1
);
alter table public.chat_policy_revisions enable row level security;
grant select on public.chat_policy_revisions to authenticated;
create policy own_chat_policy_revision on public.chat_policy_revisions for select to authenticated using(viewer=auth.uid());
alter publication supabase_realtime add table public.chat_policy_revisions;
create function app_private.bump_chat_policy() returns trigger language plpgsql set search_path = '' as $$
begin
  insert into public.chat_policy_revisions as r(viewer)
    select distinct viewer from unnest(array[coalesce(new.blocker,old.blocker),coalesce(new.blocked,old.blocked)]) v(viewer) order by viewer
    on conflict(viewer) do update set revision=r.revision+1;
  return null;
end $$;
create trigger block_chat_policy after insert or delete on public.user_blocks
  for each row execute function app_private.bump_chat_policy();

revoke execute on function app_private.pair_blocked(uuid,uuid), app_private.can_read_notice(uuid,text,uuid),
  app_private.bump_chat_policy() from public, anon, authenticated;

create or replace function app_private.messages_for(uid uuid,gid uuid,before_at timestamptz,before_id uuid) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'author',x.author,'name',p.nickname,'text',x.body,
    'replyId',reply.id,'replyText',reply.body,'kind',x.kind,'createdAt',x.created_at) order by x.created_at,x.id),'[]'::jsonb)
  from (select * from public.messages where group_id=gid and not app_private.pair_blocked(uid,author) and (before_at is null or (created_at,id)<(before_at,before_id))
    order by created_at desc,id desc limit 60) x
  left join public.profiles p on p.user_id=x.author left join public.messages reply on reply.id=x.reply_id and not app_private.pair_blocked(uid,reply.author)
  where public.can_read_group_chat(gid)
$$;

create or replace function app_private.group_card(uid uuid,gid uuid) returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('id',g.id,'name',g.name,'description',g.description,'creator',g.creator,
    'status',case when g.status not in ('DISBANDED','EXPIRED') and g.first_verified_at is null and g.deadline<=app_private.clock() then 'EXPIRED' else g.status end,
    'deadline',g.deadline,'activatedAt',g.activated_at,'canChat',app_private.open_group(gid),
    'memberCount',app_private.member_count(gid),
    'pendingCount',(select count(*) from public.group_invitations i where i.group_id=gid and i.status='PENDING'),
    'declinedCount',(select count(*) from public.group_invitations i where i.group_id=gid and i.status='DECLINED'),
    'latestMessage',(select x.body from public.messages x where x.group_id=gid and public.can_read_group_chat(gid)
      and not app_private.pair_blocked(uid,x.author)
      order by x.created_at desc,x.id desc limit 1),
    'latestAt',(select x.created_at from public.messages x where x.group_id=gid and public.can_read_group_chat(gid)
      and not app_private.pair_blocked(uid,x.author)
      order by x.created_at desc,x.id desc limit 1),
    'members',coalesce((select jsonb_agg(jsonb_build_object('id',p.user_id,'nickname',p.nickname) order by m.joined_at)
      from public.group_members m join public.profiles p using(user_id)
      where m.group_id=gid and m.left_at is null and app_private.active(p.user_id)),'[]'::jsonb),
    'unread',(select count(*) from public.messages x join public.group_members m on m.group_id=x.group_id and m.user_id=uid
      where x.group_id=gid and x.author is distinct from uid and not app_private.pair_blocked(uid,x.author) and x.created_at>coalesce(m.last_read_at,m.joined_at)))
  from public.groups g where g.id=gid and app_private.member(uid,gid)
$$;

create or replace function app_private.groups_action(uid uuid, action text, body jsonb) returns jsonb language plpgsql set search_path = '' as $$
declare gid uuid := (body->>'groupId')::uuid; target uuid; i public.group_invitations%rowtype; g public.groups%rowtype;
  m_id uuid; reply_to uuid; t timestamptz := app_private.clock(); c public.app_config%rowtype; member_total int;
begin
  select * into c from public.app_config;
  if action='create_group' then
    if not exists(select 1 from public.private_user_data where user_id=uid and social_mode='E')
      then raise exception 'E 모드에서 새 모임을 만들 수 있어요.'; end if;
    perform app_private.limit_action(uid,'create_group',6);
    if jsonb_typeof(body->'invitees') is distinct from 'array'
      then raise exception '모임에 초대할 친구를 2~5명 선택해 주세요.'; end if;
    if jsonb_array_length(body->'invitees') not between c.group_min-1 and c.group_max-1
      or (select count(distinct v) from jsonb_array_elements_text(body->'invitees') v) <> jsonb_array_length(body->'invitees')
      then raise exception '모임에 초대할 친구를 2~5명 선택해 주세요.'; end if;
    insert into public.groups(creator,name,description,created_at)
      values(uid,trim(body->>'name'),coalesce(trim(body->>'description'),''),t) returning id into gid;
    insert into public.group_members(group_id,user_id,joined_at,last_read_at) values(gid,uid,t,t);
    for target in select v::uuid from jsonb_array_elements_text(body->'invitees') v loop
      perform app_private.invite(uid,gid,target);
    end loop;
  elsif action='invite' then
    perform app_private.invite(uid,gid,(body->>'userId')::uuid);
  elsif action in ('accept_invite','decline_invite') then
    select * into i from public.group_invitations where group_id=gid and invitee=uid;
    if i.status is distinct from 'PENDING' then raise exception '응답할 수 있는 초대가 없어요.'; end if;
    if action='decline_invite' then
      update public.group_invitations set status='DECLINED' where group_id=gid and invitee=uid;
    else
      select * into g from public.groups where id=gid;
      if not app_private.invitation_open(gid,i.sender,uid)
        then raise exception '지금은 이 모임에 가입할 수 없어요.'; end if;
      update public.group_invitations set status='ACCEPTED' where group_id=gid and invitee=uid;
      insert into public.group_members(group_id,user_id,joined_at,last_read_at) values(gid,uid,t,t);
      perform app_private.event(uid,'group_invite_accepted',gid);
      member_total := app_private.member_count(gid);
      if member_total>=c.group_min and g.activated_at is null then
        update public.groups set status='ACTIVE',activated_at=t,deadline=t+make_interval(days=>c.first_meeting_days) where id=gid;
        perform app_private.system_message(gid,'모임이 시작됐어요. 14일 안에 첫 만남을 함께 준비해 보세요.');
        perform app_private.event(uid,'group_activated',gid);
      elsif g.activated_at is not null then
        perform app_private.system_message(gid,'새 구성원이 모임에 합류했어요.');
      end if;
    end if;
  elsif action in ('leave_group','send_message','mark_read') then
    if not app_private.member(uid,gid) then raise exception '모임 구성원만 이용할 수 있어요.'; end if;
    if action='leave_group' then
      if exists(select 1 from public.deposits d join public.meetings m on m.id=d.meeting_id where m.group_id=gid and d.user_id=uid and d.status in ('HELD','PAYMENT_PENDING'))
        then raise exception '진행 중인 약속 참석을 취소한 뒤 탈퇴해 주세요.'; end if;
      update public.group_members set left_at=t where group_id=gid and user_id=uid;
      if app_private.member_count(gid)=0 then
        update public.groups set status='DISBANDED' where id=gid;
      end if;
    elsif action='send_message' then
      if not app_private.open_group(gid) then raise exception '구성원이 3명 이상인 활성 모임에서 메시지를 보낼 수 있어요.'; end if;
      reply_to := (body->>'replyId')::uuid;
      if reply_to is not null and not exists(select 1 from public.messages
        where id=reply_to and group_id=gid and not app_private.pair_blocked(uid,author))
        then raise exception '이 메시지에는 답장할 수 없어요.'; end if;
      insert into public.messages(group_id,author,body,reply_id,created_at) values(gid,uid,trim(body->>'text'),reply_to,t)
      returning id into m_id;
      if not exists(select 1 from public.messages where author=uid and group_id=gid and id<>m_id) then perform app_private.event(uid,'first_message',gid); end if;
      insert into public.notifications(user_id,title,body,path,created_at,chat_author)
      select user_id,'새 그룹 메시지','모임에 새 메시지가 도착했어요.','/group/'||gid,t,uid
      from public.group_members where group_id=gid and left_at is null and user_id<>uid
        and not app_private.pair_blocked(user_id,uid);
      return jsonb_build_object('id',m_id);
    else
      update public.group_members set last_read_at=t where group_id=gid and user_id=uid;
    end if;
  end if;
  return jsonb_build_object('id',gid);
end $$;

create or replace function public.claim_push() returns jsonb language sql security definer set search_path='' as $$
  with pending as (
    select id from public.notifications where push_processed_at is null and push_attempts<5
      and app_private.can_read_notice(user_id,title,chat_author)
      and coalesce(push_lease_until,'-infinity')<=now() order by created_at limit 40 for update skip locked
  ), leased as (
    update public.notifications n set push_lease_until=now()+interval '2 minutes',push_attempts=push_attempts+1
    from pending p where n.id=p.id returning n.*
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',n.id,'attempt',n.push_attempts,
    'messages',coalesce((select jsonb_agg(jsonb_build_object('to',d.token,'title',n.title,'body',n.body,'data',jsonb_build_object('path',n.path)))
      from public.device_tokens d join public.private_user_data u using(user_id)
      where d.user_id=n.user_id and u.status='ACTIVE' and u.notifications_enabled),'[]'::jsonb)
  )),'[]'::jsonb) from leased n
$$;
