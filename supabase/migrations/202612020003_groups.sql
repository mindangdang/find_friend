create function app_private.member(uid uuid,gid uuid) returns boolean language sql stable set search_path = '' as $$
  select exists(select 1 from public.group_members where user_id=uid and group_id=gid and left_at is null)
$$;
create function app_private.member_count(gid uuid) returns int language sql stable set search_path = '' as $$
  select count(*)::int from public.group_members where group_id=gid and left_at is null and app_private.active(user_id)
$$;
create function app_private.open_group(gid uuid) returns boolean language sql stable set search_path = '' as $$
  select coalesce((select status in ('ACTIVE','MEETING_SCHEDULED','VERIFIED')
    and (first_verified_at is not null or deadline > app_private.clock())
    and app_private.member_count(gid)>=(select group_min from public.app_config)
  from public.groups where id=gid),false)
$$;
create function public.can_read_group_chat(gid uuid) returns boolean security definer language sql stable set search_path = '' as $$
  select app_private.active(auth.uid()) and app_private.member(auth.uid(),gid)
    and exists(select 1 from public.groups where id=gid and activated_at is not null)
$$;
grant select on public.messages to authenticated;
create policy chat_read on public.messages for select to authenticated using(public.can_read_group_chat(group_id));
alter publication supabase_realtime add table public.messages;

create function app_private.notice(uid uuid, heading text, copy text, url text) returns void language sql set search_path = '' as $$
  insert into public.notifications(user_id,title,body,path,created_at) values(uid,heading,copy,url,app_private.clock())
$$;
create function app_private.system_message(gid uuid, copy text) returns void language sql set search_path = '' as $$
  insert into public.messages(group_id,body,kind,created_at) values(gid,copy,'SYSTEM',app_private.clock())
$$;
create function app_private.invite(uid uuid,gid uuid,target uuid) returns void language plpgsql set search_path = '' as $$
declare g public.groups%rowtype;
begin
  select * into g from public.groups where id=gid;
  if not app_private.member(uid,gid) or g.status in ('EXPIRED','DISBANDED')
    or (g.first_verified_at is null and g.deadline <= app_private.clock()) then raise exception '초대할 수 없는 모임이에요.'; end if;
  if not app_private.eligible(uid,target) or app_private.member(target,gid) or exists(
    select 1 from public.group_members m where m.group_id=gid and m.left_at is null and not app_private.eligible(m.user_id,target))
    then raise exception '모든 구성원과 친구 조건이 맞아야 초대할 수 있어요.'; end if;
  if exists(select 1 from public.group_invitations where group_id=gid and invitee=target and status='PENDING') then return; end if;
  if app_private.member_count(gid)+(select count(*) from public.group_invitations where group_id=gid and status='PENDING')
    >= (select group_max from public.app_config) then raise exception '모임 초대 인원이 가득 찼어요.'; end if;
  insert into public.group_invitations(group_id,invitee,sender,created_at) values(gid,target,uid,app_private.clock())
    on conflict(group_id,invitee) do nothing;
  if not found then raise exception '이 모임에서 이미 응답한 초대예요.'; end if;
  perform app_private.notice(target,'새 모임 초대',g.name,'/groups');
  perform app_private.event(uid,'group_invited',gid);
end $$;
create function app_private.groups_action(uid uuid, action text, body jsonb) returns jsonb language plpgsql set search_path = '' as $$
declare gid uuid := (body->>'groupId')::uuid; target uuid; i public.group_invitations%rowtype; g public.groups%rowtype;
  m_id uuid; t timestamptz := app_private.clock(); c public.app_config%rowtype; member_total int;
begin
  select * into c from public.app_config;
  if action='create_group' then
    if jsonb_typeof(body->'invitees') is distinct from 'array' or jsonb_array_length(body->'invitees') not between c.group_min-1 and c.group_max-1
      or (select count(distinct v) from jsonb_array_elements_text(body->'invitees') v) <> jsonb_array_length(body->'invitees')
      then raise exception '모임에 초대할 친구를 2~5명 선택해 주세요.'; end if;
    insert into public.groups(creator,name,description,created_at) values(uid,trim(body->>'name'),trim(body->>'description'),t) returning id into gid;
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
      if g.status in ('EXPIRED','DISBANDED') or (g.first_verified_at is null and g.deadline <= t)
        or app_private.member_count(gid)>=c.group_max then raise exception '가입할 수 없는 모임이에요.'; end if;
      if exists(select 1 from public.group_members where group_id=gid and left_at is null and not app_private.eligible(user_id,uid))
        or exists(select 1 from public.group_members a join public.group_members b
          on b.group_id=a.group_id and a.user_id<b.user_id
          where a.group_id=gid and a.left_at is null and b.left_at is null and not app_private.eligible(a.user_id,b.user_id))
        then raise exception '현재 모든 구성원과 친구 조건이 맞아야 가입할 수 있어요.'; end if;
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
      insert into public.messages(group_id,author,body,reply_id,created_at) values(gid,uid,trim(body->>'text'),(body->>'replyId')::uuid,t)
      returning id into m_id;
      if not exists(select 1 from public.messages where author=uid and group_id=gid and id<>m_id) then perform app_private.event(uid,'first_message',gid); end if;
      insert into public.notifications(user_id,title,body,path,created_at)
      select user_id,'새 그룹 메시지','모임에 새 메시지가 도착했어요.','/group/'||gid,t
      from public.group_members where group_id=gid and left_at is null and user_id<>uid;
      return jsonb_build_object('id',m_id);
    else
      update public.group_members set last_read_at=t where group_id=gid and user_id=uid;
    end if;
  end if;
  return jsonb_build_object('id',gid);
end $$;
create function app_private.group_card(uid uuid,gid uuid) returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('id',g.id,'name',g.name,'description',g.description,'creator',g.creator,
    'status',case when g.status not in ('DISBANDED','EXPIRED') and g.first_verified_at is null and g.deadline<=app_private.clock() then 'EXPIRED' else g.status end,
    'deadline',g.deadline,'activatedAt',g.activated_at,'canChat',app_private.open_group(gid),
    'memberCount',app_private.member_count(gid),
    'members',coalesce((select jsonb_agg(jsonb_build_object('id',p.user_id,'nickname',p.nickname) order by m.joined_at)
      from public.group_members m join public.profiles p using(user_id)
      where m.group_id=gid and m.left_at is null and app_private.active(p.user_id)),'[]'::jsonb),
    'unread',(select count(*) from public.messages x join public.group_members m on m.group_id=x.group_id and m.user_id=uid
      where x.group_id=gid and x.author is distinct from uid and x.created_at>coalesce(m.last_read_at,m.joined_at)))
  from public.groups g where g.id=gid and app_private.member(uid,gid)
$$;
create function app_private.messages_for(uid uuid,gid uuid,before_at timestamptz,before_id uuid) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'author',x.author,'name',p.nickname,'text',x.body,
    'replyId',x.reply_id,'replyText',reply.body,'kind',x.kind,'createdAt',x.created_at) order by x.created_at,x.id),'[]'::jsonb)
  from (select * from public.messages where group_id=gid and (before_at is null or (created_at,id)<(before_at,before_id))
    order by created_at desc,id desc limit 60) x
  left join public.profiles p on p.user_id=x.author left join public.messages reply on reply.id=x.reply_id
  where public.can_read_group_chat(gid)
$$;
