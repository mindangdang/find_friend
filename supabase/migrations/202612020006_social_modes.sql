-- V2 social preferences are opt-in. Existing accounts keep all memberships and records.
alter table public.private_user_data
  add column social_mode text check (social_mode in ('E','I')),
  add column accepting_invites boolean not null default true;

create function app_private.social_preferences(uid uuid, body jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare preference text := body->>'mode'; current_mode text;
begin
  select social_mode into current_mode from public.private_user_data where user_id=uid;
  if exists(select 1 from public.private_user_data where user_id=uid and status in ('RESTRICTED','DELETION_REQUESTED'))
    then raise exception '현재 계정 설정을 변경할 수 없어요.'; end if;
  if jsonb_typeof(body) is distinct from 'object'
    or (body ? 'mode' and (preference is null or preference not in ('E','I')))
    or (body ? 'acceptingInvites' and (jsonb_typeof(body->'acceptingInvites') is distinct from 'boolean'
      or coalesce(preference,current_mode) is distinct from 'I'))
    or not (body ?| array['mode','acceptingInvites'])
    then raise exception '친구 모드와 초대 수신 설정을 확인해 주세요.'; end if;
  insert into public.private_user_data(user_id,social_mode,accepting_invites)
    values(uid,preference,coalesce((body->>'acceptingInvites')::boolean,true))
  on conflict(user_id) do update set social_mode=coalesce(excluded.social_mode,private_user_data.social_mode),
    accepting_invites=coalesce((body->>'acceptingInvites')::boolean,private_user_data.accepting_invites);
  return jsonb_build_object('ok',true);
end $$;

create function app_private.receptive(uid uuid) returns boolean language sql stable set search_path = '' as $$
  select exists(select 1 from public.private_user_data where user_id=uid and social_mode='I' and accepting_invites)
$$;

create function app_private.group_all_eligible(gid uuid, candidate uuid) returns boolean
language sql stable set search_path = '' as $$
  select not exists(select 1 from public.group_members m where m.group_id=gid
      and m.left_at is null and not app_private.eligible(m.user_id,candidate))
    and not exists(select 1 from public.group_members a join public.group_members b
      on b.group_id=a.group_id and a.user_id<b.user_id
      where a.group_id=gid and a.left_at is null and b.left_at is null and not app_private.eligible(a.user_id,b.user_id))
$$;

create function app_private.invitation_open(gid uuid, sender_id uuid, target_id uuid) returns boolean
language sql stable set search_path = '' as $$
  select app_private.member(sender_id,gid) and app_private.eligible(sender_id,target_id)
    and app_private.group_all_eligible(gid,target_id)
    and exists(select 1 from public.groups g where g.id=gid and g.status not in ('EXPIRED','DISBANDED')
      and (g.deadline is null or g.deadline>app_private.clock() or g.first_verified_at is not null))
    and app_private.member_count(gid)<(select group_max from public.app_config)
$$;

create function app_private.visible_person(viewer uuid, target uuid) returns boolean
language sql stable set search_path = '' as $$
  select app_private.eligible(viewer,target) and (
    (app_private.receptive(target) and exists(select 1 from public.private_user_data where user_id=viewer and social_mode='E'))
    or exists(select 1 from public.group_members a join public.group_members b using(group_id)
      where a.user_id=viewer and b.user_id=target and a.left_at is null and b.left_at is null)
    or exists(select 1 from public.group_invitations i
      where i.invitee=viewer and i.status='PENDING' and app_private.invitation_open(i.group_id,i.sender,viewer)
      and app_private.member(target,i.group_id)))
$$;

create or replace function public.can_read_profile(uid uuid) returns boolean security definer language sql stable set search_path = '' as $$
  select auth.uid() is not null and (auth.uid() = uid or app_private.visible_person(auth.uid(),uid))
$$;

create or replace function app_private.onboarding(uid uuid, action text, body jsonb) returns jsonb language plpgsql set search_path = '' as $$
declare t timestamptz := app_private.clock(); loc extensions.geography; photo text; region_name text;
begin
  if action='terms' then
    insert into public.private_user_data(user_id,terms_at) values(uid,t) on conflict(user_id) do update set terms_at=excluded.terms_at where private_user_data.terms_at is null;
    if found then perform app_private.event(uid,'signup_started'); end if;
  elsif action='mock_identity' then
    perform app_private.mock_identity_verification(uid);
  elsif action='mock_face' then
    perform app_private.mock_face_verification(uid,body->>'photo');
  elsif action in ('save_profile','set_location') then
    if not exists(select 1 from public.private_user_data u where u.user_id=uid and u.identity_at is not null
      and u.face_at is not null and u.status in ('PENDING','ACTIVE')) then raise exception '인증을 먼저 완료해 주세요.'; end if;
    if action='set_location' or not exists(select 1 from public.user_locations where user_id=uid) then
      region_name := trim(body->>'region');
      if region_name is null or region_name !~ '^[가-힣]+( [가-힣]+){0,2}(구|시|군|읍|면|동|도)$' or length(region_name)>30
        then raise exception '주소 대신 행정구역만 입력해 주세요.'; end if;
      loc := app_private.points((body->>'lon')::double precision,(body->>'lat')::double precision);
      insert into public.user_locations(user_id,point,region) values(uid,loc,region_name)
        on conflict(user_id) do update set point=excluded.point,region=excluded.region,revision=gen_random_uuid();
      delete from public.transit_time_cache where from_id=uid or to_id=uid;
      perform app_private.mock_transit_routing(uid);
      update public.profiles set region=region_name where user_id=uid;
    end if;
    if action='save_profile' then
      select f.photo_path into photo from public.face_verifications f join public.private_user_data u
        on f.user_id=u.user_id and f.verified_at=u.face_at where f.user_id=uid order by f.id desc limit 1;
      if photo is null or jsonb_typeof(body->'interests') is distinct from 'array' or jsonb_array_length(body->'interests') not between 1 and 10
        then raise exception '사진 인증과 관심사를 확인해 주세요.'; end if;
      insert into public.profiles(user_id,nickname,gender,photo_path,bio,region,last_active)
      select uid,trim(body->>'nickname'),body->>'gender',photo,trim(body->>'bio'),l.region,t
      from public.user_locations l where l.user_id=uid
      on conflict(user_id) do update set nickname=excluded.nickname,gender=excluded.gender,photo_path=excluded.photo_path,bio=excluded.bio,last_active=t;
      delete from public.user_interests where user_id=uid;
      insert into public.user_interests select uid,i from jsonb_array_elements_text(body->'interests') i group by i;
      update public.private_user_data set status='ACTIVE' where user_id=uid and status='PENDING';
      if found then perform app_private.event(uid,'signup_completed'); end if;
    end if;
  end if;
  return jsonb_build_object('ok',true);
end $$;

create function app_private.discovery(uid uuid, page_offset int, tag text, group_scope uuid) returns jsonb
language sql stable set search_path = '' as $$
  with ranked as (
    select p.user_id,
      c.w_transit * (1 - app_private.minutes(uid,p.user_id)::numeric/c.transit_max)
      + c.w_interest * coalesce(sim.shared::numeric/nullif(sim.total,0),0)
      + c.w_age * (1 - abs(app_private.age(uid)-app_private.age(p.user_id))::numeric/c.age_gap)
      + c.w_activity * greatest(0,1 - greatest(0,extract(epoch from app_private.clock()-p.last_active))/2592000) as score
    from public.user_locations l
    join public.user_locations nearby on nearby.user_id<>uid
    join public.profiles p on p.user_id=nearby.user_id
    cross join public.app_config c
    cross join lateral (
      select count(*) filter(where n=2) shared,count(*) total from (
        select count(*) n from public.user_interests where user_id in (uid,p.user_id) group by interest_id
      ) s
    ) sim
    where l.user_id=uid and extensions.st_dwithin(l.point,nearby.point,c.prefilter_m)
    and app_private.receptive(p.user_id) and app_private.eligible(uid,p.user_id)
    and (group_scope is null or (
      app_private.group_all_eligible(group_scope,p.user_id)
      and not exists(select 1 from public.group_invitations i where i.group_id=group_scope and i.invitee=p.user_id)))
    and (tag is null or exists(
      select 1 from public.user_interests i where i.user_id=p.user_id and i.interest_id=tag))
    order by score desc,p.user_id limit 24 offset greatest(0,least(page_offset,100000))
  )
  select coalesce(jsonb_agg(app_private.profile_card(uid,user_id) order by score desc,user_id),'[]'::jsonb) from ranked
$$;

create or replace function app_private.recommendations(uid uuid, page_offset int, tag text) returns jsonb
language sql stable set search_path = '' as $$
  select case when exists(select 1 from public.private_user_data where user_id=uid and social_mode='E')
    then app_private.discovery(uid,page_offset,tag,null) else '[]'::jsonb end
$$;

create or replace function app_private.invite(uid uuid,gid uuid,target uuid) returns void language plpgsql set search_path = '' as $$
declare g public.groups%rowtype;
begin
  select * into g from public.groups where id=gid;
  if not app_private.member(uid,gid) or g.status in ('EXPIRED','DISBANDED')
    or (g.first_verified_at is null and g.deadline <= app_private.clock()) then raise exception '초대할 수 없는 모임이에요.'; end if;
  if exists(select 1 from public.group_invitations where group_id=gid and invitee=target and status='PENDING') then return; end if;
  if not app_private.receptive(target) then raise exception '지금 초대를 받을 수 없는 친구예요.'; end if;
  if not app_private.eligible(uid,target) or not app_private.group_all_eligible(gid,target)
    then raise exception '모든 구성원과 친구 조건이 맞아야 초대할 수 있어요.'; end if;
  perform app_private.limit_action(uid,'group_invite',24);
  if app_private.member_count(gid)+(select count(*) from public.group_invitations where group_id=gid and status='PENDING')
    >= (select group_max from public.app_config) then raise exception '모임 초대 인원이 가득 찼어요.'; end if;
  insert into public.group_invitations(group_id,invitee,sender,created_at) values(gid,target,uid,app_private.clock())
    on conflict(group_id,invitee) do nothing;
  if not found then raise exception '이 모임에서 이미 응답한 초대예요.'; end if;
  perform app_private.notice(target,'새 모임 초대',g.name,'/groups');
  perform app_private.event(uid,'group_invited',gid);
end $$;

create or replace function app_private.groups_action(uid uuid, action text, body jsonb) returns jsonb language plpgsql set search_path = '' as $$
declare gid uuid := (body->>'groupId')::uuid; target uuid; i public.group_invitations%rowtype; g public.groups%rowtype;
  m_id uuid; t timestamptz := app_private.clock(); c public.app_config%rowtype; member_total int;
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

create or replace function app_private.group_card(uid uuid,gid uuid) returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('id',g.id,'name',g.name,'description',g.description,'creator',g.creator,
    'status',case when g.status not in ('DISBANDED','EXPIRED') and g.first_verified_at is null and g.deadline<=app_private.clock() then 'EXPIRED' else g.status end,
    'deadline',g.deadline,'activatedAt',g.activated_at,'canChat',app_private.open_group(gid),
    'memberCount',app_private.member_count(gid),
    'pendingCount',(select count(*) from public.group_invitations i where i.group_id=gid and i.status='PENDING'),
    'declinedCount',(select count(*) from public.group_invitations i where i.group_id=gid and i.status='DECLINED'),
    'latestMessage',(select x.body from public.messages x where x.group_id=gid and public.can_read_group_chat(gid)
      order by x.created_at desc,x.id desc limit 1),
    'latestAt',(select x.created_at from public.messages x where x.group_id=gid and public.can_read_group_chat(gid)
      order by x.created_at desc,x.id desc limit 1),
    'members',coalesce((select jsonb_agg(jsonb_build_object('id',p.user_id,'nickname',p.nickname) order by m.joined_at)
      from public.group_members m join public.profiles p using(user_id)
      where m.group_id=gid and m.left_at is null and app_private.active(p.user_id)),'[]'::jsonb),
    'unread',(select count(*) from public.messages x join public.group_members m on m.group_id=x.group_id and m.user_id=uid
      where x.group_id=gid and x.author is distinct from uid and x.created_at>coalesce(m.last_read_at,m.joined_at)))
  from public.groups g where g.id=gid and app_private.member(uid,gid)
$$;

create or replace function app_private.self(uid uuid) returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('id',uid,'now',app_private.clock(),'active',app_private.active(uid),
    'status',coalesce(u.status,'PENDING'),'socialMode',u.social_mode,'acceptingInvites',coalesce(u.accepting_invites,true),'terms',u.terms_at is not null,'identity',u.identity_at is not null,'face',u.face_at is not null,
    'age',app_private.age(uid),'admin',app_private.is_admin(uid),'notificationsEnabled',coalesce(u.notifications_enabled,true),
    'nickname',p.nickname,'gender',p.gender,'photo',coalesce(p.photo_path,(select f.photo_path from public.face_verifications f where f.user_id=uid order by id desc limit 1)),
    'bio',p.bio,'region',l.region,'interests',coalesce((select jsonb_agg(interest_id order by interest_id) from public.user_interests where user_id=uid),'[]'::jsonb))
  from (select uid as user_id) s left join public.private_user_data u using(user_id)
  left join public.profiles p using(user_id) left join public.user_locations l using(user_id)
$$;

create or replace function public.app_query(action text, body jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); answer jsonb; gid uuid; target uuid;
begin
  if uid is null then raise exception '로그인이 필요해요.'; end if;
  if action='self' then return app_private.self(uid); end if;
  if action='interests' then return (select jsonb_agg(to_jsonb(i) order by label) from public.interests i); end if;
  if not app_private.active(uid) then raise exception '가입 및 인증을 완료해 주세요.'; end if;
  case action
    when 'recommendations' then
      if coalesce((body->>'offset')::int,0)=0 then
        perform app_private.limit_action(uid,'recommendations',45);
        perform app_private.event(uid,'recommendations_viewed');
      end if;
      answer := app_private.recommendations(uid,coalesce((body->>'offset')::int,0),body->>'tag');
    when 'group_candidates' then
      gid := (body->>'id')::uuid;
      if not app_private.member(uid,gid) then raise exception '모임 구성원만 친구를 초대할 수 있어요.'; end if;
      perform app_private.limit_action(uid,'group_candidates',45);
      answer := case when exists(select 1 from public.groups g where g.id=gid and g.status not in ('EXPIRED','DISBANDED')
        and (g.deadline is null or g.deadline>app_private.clock() or g.first_verified_at is not null))
        and app_private.member_count(gid)+(select count(*) from public.group_invitations i where i.group_id=gid and i.status='PENDING')
          < (select group_max from public.app_config)
        then app_private.discovery(uid,coalesce((body->>'offset')::int,0),body->>'tag',gid) else '[]'::jsonb end;
    when 'profile' then
      target := (body->>'id')::uuid;
      if app_private.visible_person(uid,target) then
        answer := app_private.profile_card(uid,target) || jsonb_build_object('inviteEligible',app_private.receptive(target)
          and exists(select 1 from public.private_user_data where user_id=uid and social_mode='E'));
      end if;
    when 'groups' then
      answer := (select coalesce(jsonb_agg(app_private.group_card(uid,g.id) order by g.created_at desc),'[]'::jsonb)
        from public.groups g join public.group_members m on m.group_id=g.id where m.user_id=uid and m.left_at is null);
    when 'group' then answer := app_private.group_card(uid,(body->>'id')::uuid);
    when 'invites' then
      answer := (select coalesce(jsonb_agg(jsonb_build_object('id',g.id,'name',g.name,'description',g.description,
        'sender',p.nickname,'senderProfile',app_private.profile_card(uid,i.sender),'date',i.created_at,
        'members',(select coalesce(jsonb_agg(jsonb_build_object('id',mp.user_id,'nickname',mp.nickname)
          order by gm.joined_at,mp.user_id),'[]'::jsonb)
          from public.group_members gm join public.profiles mp using(user_id)
          where gm.group_id=g.id and gm.left_at is null and gm.user_id<>i.sender and app_private.eligible(uid,gm.user_id)))
        order by i.created_at desc),'[]'::jsonb) from public.group_invitations i join public.groups g on i.group_id=g.id
        join public.profiles p on p.user_id=i.sender where i.invitee=uid and i.status='PENDING'
        and app_private.invitation_open(g.id,i.sender,uid));
    when 'chat' then
      gid := (body->>'id')::uuid;
      if not public.can_read_group_chat(gid) then raise exception '모임 구성원만 대화를 볼 수 있어요.'; end if;
      answer := app_private.messages_for(uid,gid,(body->>'beforeAt')::timestamptz,(body->>'beforeId')::uuid);
    when 'meetings' then
      answer := (select coalesce(jsonb_agg(app_private.meeting_card(uid,m.id) order by m.starts_at nulls last,m.created_at desc),'[]'::jsonb)
        from public.meetings m where app_private.member(uid,m.group_id));
    when 'meeting' then answer := app_private.meeting_card(uid,(body->>'id')::uuid);
    when 'deposits' then
      answer := (select coalesce(jsonb_agg(jsonb_build_object('id',d.id,'meetingId',m.id,'title',m.title,'amount',d.amount,'version',d.version,
        'status',d.status,'dispute',(select status from public.disputes where deposit_id=d.id)) order by m.created_at desc,d.version desc),'[]'::jsonb)
        from public.deposits d join public.meetings m on m.id=d.meeting_id where d.user_id=uid);
    when 'blocks' then
      answer := (select coalesce(jsonb_agg(jsonb_build_object('id',p.user_id,'name',p.nickname)),'[]'::jsonb)
        from public.user_blocks b join public.profiles p on p.user_id=b.blocked where b.blocker=uid);
    when 'notifications' then
      answer := (select coalesce(jsonb_agg(to_jsonb(n)-array['user_id','push_processed_at','push_lease_until','push_attempts'] order by created_at desc),'[]'::jsonb)
        from (select * from public.notifications where user_id=uid order by created_at desc limit 60) n);
    when 'moderation' then
      if not app_private.is_admin(uid) then raise exception '관리자 권한이 필요해요.'; end if;
      answer := jsonb_build_object('reports',(select coalesce(jsonb_agg(to_jsonb(r) order by created_at),'[]'::jsonb)
        from (select * from public.reports where status='OPEN' order by created_at limit 100) r),
        'disputes',(select coalesce(jsonb_agg(to_jsonb(d) order by created_at),'[]'::jsonb)
        from (select * from public.disputes where status='OPEN' order by created_at limit 100) d),
        'noShows',(select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) from (
          select d.id,m.title from public.deposits d join public.meetings m on m.id=d.meeting_id
          join public.meeting_participants p on (p.meeting_id,p.user_id,p.version)=(d.meeting_id,d.user_id,d.version)
          where d.status='UNDER_REVIEW' and p.state='REVIEW'
          and not exists(select 1 from public.disputes a where a.deposit_id=d.id and a.status='OPEN')
          order by m.starts_at limit 100) x));
    else raise exception '지원하지 않는 조회입니다.';
  end case;
  return answer;
end $$;

create or replace function public.app_command(action text, body jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); t timestamptz; target uuid; gid uuid; mid uuid; did uuid; report_id uuid; loc jsonb; decision text;
begin
  if uid is null then raise exception '로그인이 필요해요.'; end if;
  if length(coalesce(body::text,''))>16000 then raise exception '요청이 너무 길어요.'; end if;
  perform app_private.limit_action(uid,'commands',case when action='send_message' then 120 else 80 end);
  perform app_private.lock_state();
  t := app_private.clock();
  if action='social_preferences' then return app_private.social_preferences(uid,body); end if;
  if action in ('terms','mock_identity','mock_face','save_profile','set_location') then return app_private.onboarding(uid,action,body); end if;
  if action='delete_request' then
    update public.private_user_data set status='DELETION_REQUESTED' where user_id=uid;
    delete from public.device_tokens where user_id=uid;
    perform app_private.event(uid,'deletion_requested');
    return jsonb_build_object('ok',true);
  end if;
  if not app_private.active(uid) then raise exception '가입 및 인증을 완료해 주세요.'; end if;
  if action not in ('mark_read','clock','mock_checkin') then
    update public.profiles set last_active=t where user_id=uid and last_active<t-interval '10 minutes';
  end if;
  if action in ('create_group','invite','accept_invite','decline_invite','leave_group','send_message','mark_read') then
    return app_private.groups_action(uid,action,body);
  end if;
  if action in ('propose_meeting','revise_meeting','vote','select_candidate','attend','pay','cancel_attendance','cancel_meeting','checkin','dispute') then
    return app_private.meetings_action(uid,action,body);
  end if;
  if action='mock_checkin' then
    if not app_private.mock() then raise exception '테스트 환경 전용 기능입니다.'; end if;
    mid := (body->>'meetingId')::uuid;
    loc := app_private.mock_location(uid,mid);
    return app_private.meetings_action(uid,'checkin',loc);
  elsif action='clock' then
    if not app_private.mock() then raise exception '테스트 환경 전용 기능입니다.'; end if;
    if body ? 'reset' and (body->>'reset')::boolean then
      update app_private.runtime set test_now=null where singleton;
    elsif body ? 'meetingId' then
      select starts_at into t from public.meetings where id=(body->>'meetingId')::uuid and app_private.member(uid,group_id);
      if t is null or t<app_private.clock() then raise exception '앞으로 진행할 약속을 선택해 주세요.'; end if;
      update app_private.runtime set test_now=t where singleton;
    else
      update app_private.runtime set test_now=t+make_interval(mins=>greatest(1,least((body->>'minutes')::int,21600))) where singleton;
    end if;
    perform app_private.maintenance();
  elsif action='block' then
    target := (body->>'userId')::uuid;
    if not app_private.eligible(uid,target) and not exists(select 1 from public.group_members m
      where m.user_id=target and m.left_at is null and app_private.member(uid,m.group_id)) then raise exception '차단할 수 없는 사용자예요.'; end if;
    insert into public.user_blocks(blocker,blocked,created_at) values(uid,target,t) on conflict do nothing;
    update public.group_invitations set status='DECLINED' where status='PENDING' and (sender,invitee) in ((uid,target),(target,uid));
  elsif action='unblock' then
    delete from public.user_blocks where blocker=uid and blocked=(body->>'userId')::uuid;
  elsif action='report' then
    target := (body->>'userId')::uuid; gid := (body->>'groupId')::uuid; mid := (body->>'messageId')::uuid;
    if num_nonnulls(target,gid,mid)<>1 or
      (target is not null and not app_private.eligible(uid,target) and not exists(select 1 from public.group_members m
        where m.user_id=target and m.left_at is null and app_private.member(uid,m.group_id))) or
      (gid is not null and not app_private.member(uid,gid)) or
      (mid is not null and not exists(select 1 from public.messages where id=mid and public.can_read_group_chat(group_id)))
      then raise exception '신고 대상을 확인해 주세요.'; end if;
    insert into public.reports(reporter,target_user,target_group,target_message,reason,created_at)
    values(uid,target,gid,mid,trim(body->>'reason'),t);
  elsif action='notifications_settings' then
    update public.private_user_data set notifications_enabled=(body->>'enabled')::boolean where user_id=uid;
    if not (body->>'enabled')::boolean then delete from public.device_tokens where user_id=uid; end if;
  elsif action='register_push' then
    if (body->>'token') is null or (body->>'token') !~ '^(Expo|Exponent)PushToken\[[a-zA-Z0-9_-]{6,120}\]$'
      or not exists(select 1 from public.private_user_data where user_id=uid and notifications_enabled)
      then raise exception '알림 설정과 기기 토큰을 확인해 주세요.'; end if;
    insert into public.device_tokens(token,user_id,created_at) values(body->>'token',uid,t)
    on conflict(token) do update set user_id=excluded.user_id,created_at=excluded.created_at;
  elsif action='unregister_push' then
    delete from public.device_tokens where user_id=uid and token=body->>'token';
  elsif action='read_notification' then
    update public.notifications set read_at=t where user_id=uid and id=(body->>'id')::uuid;
  elsif action in ('review_report','review_dispute','review_no_show') then
    if not app_private.is_admin(uid) then raise exception '관리자 권한이 필요해요.'; end if;
    decision := body->>'decision';
    if action='review_report' then
      report_id := (body->>'id')::uuid;
      if decision is null or decision not in ('DISMISSED','RESOLVED','RESTRICT') then raise exception '검토 결과를 선택해 주세요.'; end if;
      update public.reports set status=case when decision='RESTRICT' then 'RESOLVED' else decision end
        where id=report_id and status='OPEN' returning target_user into target;
      if not found then raise exception '처리할 신고가 없어요.'; end if;
      if decision='RESTRICT' then
        if target is null then raise exception '계정 제한은 사용자 신고에서 선택해 주세요.'; end if;
        update public.private_user_data set status='RESTRICTED' where user_id=target and status='ACTIVE';
      end if;
      perform app_private.event(uid,'report_reviewed',report_id);
    elsif action='review_dispute' then
      if decision is null or decision not in ('RESOLVED','REJECTED') then raise exception '검토 결과를 선택해 주세요.'; end if;
      update public.disputes set status=decision where id=(body->>'id')::uuid and status='OPEN' returning deposit_id into did;
      if not found then raise exception '처리할 이의제기가 없어요.'; end if;
      if decision='RESOLVED' then perform app_private.refund(did,uid); end if;
      perform app_private.event(uid,'dispute_reviewed',did);
    else
      did := (body->>'id')::uuid;
      if exists(select 1 from public.disputes where deposit_id=did and status='OPEN') then raise exception '이의제기가 진행 중이에요.'; end if;
      update public.meeting_participants p set state='NO_SHOW' from public.deposits d
        where d.id=did and d.status='UNDER_REVIEW' and (p.meeting_id,p.user_id,p.version)=(d.meeting_id,d.user_id,d.version) and p.state='REVIEW';
      if not found then raise exception '심사할 참석 기록이 없어요.'; end if;
      perform app_private.event(uid,'no_show_confirmed',did);
    end if;
  else raise exception '지원하지 않는 요청입니다.';
  end if;
  return jsonb_build_object('ok',true);
end $$;

revoke execute on function app_private.social_preferences(uuid,jsonb), app_private.receptive(uuid),
  app_private.group_all_eligible(uuid,uuid), app_private.invitation_open(uuid,uuid,uuid),
  app_private.visible_person(uuid,uuid), app_private.discovery(uuid,int,text,uuid) from public, anon, authenticated;

create or replace function app_private.meeting_card(uid uuid, mid uuid) returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('id',m.id,'groupId',m.group_id,'groupName',g.name,'proposer',m.proposer,'title',m.title,'place',m.place,'address',m.address,
    'lat',extensions.st_y(m.point::extensions.geometry),'lon',extensions.st_x(m.point::extensions.geometry),
    'startsAt',m.starts_at,'status',m.status,'version',m.version,'amount',m.deposit_amount,'closedAt',m.closed_at,
    'now',app_private.clock(),
    'checkinOpensAt',m.starts_at-make_interval(mins=>c.checkin_before),
    'checkinClosesAt',m.starts_at+make_interval(mins=>c.checkin_after),
    'cancelUntil',m.starts_at-make_interval(hours=>c.cancellation_hours),
    'canCheckIn',m.status in ('CONFIRMED','VERIFIED') and m.closed_at is null and
      app_private.clock() between m.starts_at-make_interval(mins=>c.checkin_before) and m.starts_at+make_interval(mins=>c.checkin_after)
      and (g.first_verified_at is not null or app_private.clock()<=g.deadline),
    'candidates',coalesce((select jsonb_agg(jsonb_build_object('id',v.id,'startsAt',v.starts_at,
       'votes',(select count(*) from public.meeting_votes w where w.candidate_id=v.id and app_private.member(w.user_id,m.group_id)),
       'voted',exists(select 1 from public.meeting_votes w where w.candidate_id=v.id and w.user_id=uid)) order by v.starts_at)
      from public.meeting_candidates v where v.meeting_id=m.id and v.version=m.version),'[]'::jsonb),
    'participants',coalesce((select jsonb_agg(jsonb_build_object('id',p.user_id,'name',pr.nickname,'state',p.state) order by pr.nickname)
      from public.meeting_participants p join public.profiles pr using(user_id) where p.meeting_id=m.id and p.version=m.version),'[]'::jsonb),
    'myDeposit',(select d.status from public.deposits d where d.meeting_id=m.id and d.version=m.version and d.user_id=uid))
  from public.meetings m join public.groups g on g.id=m.group_id cross join public.app_config c
  where m.id=mid and app_private.member(uid,m.group_id)
$$;
