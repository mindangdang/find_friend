create function app_private.is_admin(uid uuid) returns boolean language sql stable set search_path = '' as $$
  select exists(select 1 from app_private.admins where user_id=uid)
$$;
create function app_private.self(uid uuid) returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('id',uid,'now',app_private.clock(),'active',app_private.active(uid),
    'status',coalesce(u.status,'PENDING'),'terms',u.terms_at is not null,'identity',u.identity_at is not null,'face',u.face_at is not null,
    'age',app_private.age(uid),'admin',app_private.is_admin(uid),'notificationsEnabled',coalesce(u.notifications_enabled,true),
    'nickname',p.nickname,'gender',p.gender,'photo',coalesce(p.photo_path,(select f.photo_path from public.face_verifications f where f.user_id=uid order by id desc limit 1)),
    'bio',p.bio,'region',l.region,'interests',coalesce((select jsonb_agg(interest_id order by interest_id) from public.user_interests where user_id=uid),'[]'::jsonb))
  from (select uid as user_id) s left join public.private_user_data u using(user_id)
  left join public.profiles p using(user_id) left join public.user_locations l using(user_id)
$$;
create function public.app_query(action text, body jsonb default '{}'::jsonb) returns jsonb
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
    when 'profile' then
      target := (body->>'id')::uuid;
      answer := app_private.profile_card(uid,target);
    when 'groups' then
      answer := (select coalesce(jsonb_agg(app_private.group_card(uid,g.id) order by g.created_at desc),'[]'::jsonb)
        from public.groups g join public.group_members m on m.group_id=g.id where m.user_id=uid and m.left_at is null);
    when 'group' then answer := app_private.group_card(uid,(body->>'id')::uuid);
    when 'invites' then
      answer := (select coalesce(jsonb_agg(jsonb_build_object('id',g.id,'name',g.name,'description',g.description,'sender',p.nickname,'date',i.created_at)
        order by i.created_at desc),'[]'::jsonb) from public.group_invitations i join public.groups g on i.group_id=g.id
        left join public.profiles p on p.user_id=i.sender where i.invitee=uid and i.status='PENDING'
          and g.status not in ('EXPIRED','DISBANDED') and (g.deadline is null or g.deadline>app_private.clock() or g.first_verified_at is not null));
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

create function app_private.mock_location(uid uuid, mid uuid) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('meetingId',mid,'lat',extensions.st_y(m.point::extensions.geometry),
    'lon',extensions.st_x(m.point::extensions.geometry),'measuredAt',app_private.clock(),'accuracy',8)
  from public.meetings m where app_private.mock() and m.id=mid and app_private.member(uid,m.group_id)
$$;

create function public.app_command(action text, body jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); t timestamptz; target uuid; gid uuid; mid uuid; did uuid; report_id uuid; loc jsonb; decision text;
begin
  if uid is null then raise exception '로그인이 필요해요.'; end if;
  if length(coalesce(body::text,''))>16000 then raise exception '요청이 너무 길어요.'; end if;
  perform app_private.limit_action(uid,'commands',case when action='send_message' then 120 else 80 end);
  perform app_private.lock_state();
  t := app_private.clock();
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

create view app_private.trust_metrics as
select p.user_id,
  (select count(distinct c.meeting_id) from public.meeting_checkins c join public.meetings m on m.id=c.meeting_id
     where c.user_id=p.user_id and m.verified_at is not null) as completed_meetings,
  (select count(distinct a.meeting_id) from public.meeting_participants a join public.meetings m on m.id=a.meeting_id
     where a.user_id=p.user_id and m.status in ('CONFIRMED','VERIFIED','CLOSED')) as confirmed_meetings,
  (select count(*) from public.meeting_checkins k where k.user_id=p.user_id and k.status='CHECKED_IN') as attended,
  (select count(*) from public.meeting_participants a where a.user_id=p.user_id and a.state='NO_SHOW') as confirmed_no_shows,
  (select count(*) from public.reports r where r.target_user=p.user_id and r.status='RESOLVED') as resolved_reports
from public.profiles p;

create view app_private.mvp_metrics as
select
  (select avg((exists(select 1 from public.group_members m where m.user_id=p.user_id and m.joined_at between p.created_at and p.created_at+interval '14 days'))::int)
    from public.private_user_data p where p.created_at <= app_private.clock()-interval '14 days' and p.identity_at is not null and p.face_at is not null) as signup_group_rate_14d,
  (select avg((first_verified_at<=deadline and first_verified_at is not null)::int) from public.groups where deadline<=app_private.clock()) as group_meeting_rate_14d,
  (select avg((p.state='CHECKED_IN')::int) from public.meeting_participants p join public.meetings m on m.id=p.meeting_id and m.version=p.version
    where m.status in ('CLOSED','VERIFIED') and m.closed_at is not null and p.state<>'CANCELLED') as attendance_rate,
  (select avg((p.state='NO_SHOW')::int) from public.meeting_participants p join public.meetings m on m.id=p.meeting_id and m.version=p.version
    where m.closed_at is not null and p.state not in ('ATTENDING','CANCELLED')) as confirmed_no_show_rate,
  (select avg((exists(select 1 from public.meetings m where m.group_id=g.id and m.verified_at>g.first_verified_at and m.verified_at<=g.first_verified_at+interval '30 days'))::int)
    from public.groups g where g.first_verified_at<=app_private.clock()-interval '30 days') as repeat_meeting_rate_30d,
  (select avg(completed_meetings) from app_private.trust_metrics) as meetings_per_user;

create function public.claim_push() returns jsonb language sql security definer set search_path='' as $$
  with pending as (
    select id from public.notifications where push_processed_at is null and push_attempts<5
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
create function public.finish_push(batch jsonb) returns void language sql security definer set search_path='' as $$
  update public.notifications n set push_processed_at=now(),push_lease_until=null
  from jsonb_to_recordset(batch) as p(id uuid,attempt int)
  where n.id=p.id and n.push_attempts=p.attempt and n.push_processed_at is null
$$;

revoke execute on all functions in schema app_private from public, anon, authenticated;
revoke execute on function public.app_query(text,jsonb),public.app_command(text,jsonb),public.can_read_profile(uuid),public.can_read_group_chat(uuid),
  public.dev_seed_email(int),public.dev_mock_enabled(),public.record_identity(uuid,text,text,date),public.record_face(uuid,text,text,text),
  public.claim_routes(uuid),public.store_route(uuid,uuid,uuid,uuid,int),public.claim_push(),public.finish_push(jsonb) from public, anon, authenticated;
grant execute on function public.app_query(text,jsonb),public.app_command(text,jsonb),public.can_read_profile(uuid),public.can_read_group_chat(uuid) to authenticated;
grant execute on function public.dev_seed_email(int),public.dev_mock_enabled(),public.record_identity(uuid,text,text,date),public.record_face(uuid,text,text,text),
  public.claim_routes(uuid),public.store_route(uuid,uuid,uuid,uuid,int),public.claim_push(),public.finish_push(jsonb) to service_role;
