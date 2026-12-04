-- Meeting transitions retain the existing public API and run under the group lock.
create function app_private.change_meeting(uid uuid, action text, body jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare mid uuid := (body->>'meetingId')::uuid; m public.meetings%rowtype;
  response jsonb; chosen uuid; chosen_time timestamptz; valid_count int;
  t timestamptz := case when app_private.mock() then app_private.clock() else clock_timestamp() end;
begin
  if action='select_candidate' then
    select * into m from public.meetings where id=mid;
    -- Older clients can acknowledge the identical selection after a successful auto-selection.
    if m.proposer=uid and m.status in ('FUNDING','CONFIRMED') and app_private.member(uid,m.group_id)
      and exists(select 1 from public.meeting_candidates
        where id=(body->>'candidateId')::uuid and meeting_id=m.id and version=m.version and starts_at=m.starts_at)
      then return jsonb_build_object('id',m.id); end if;
  end if;
  response := app_private.meetings_action(uid,action,body);
  if action<>'vote' or coalesce((body->>'remove')::boolean,false) then return response; end if;

  select * into m from public.meetings where id=mid;
  if app_private.member_count(m.group_id)<>3 then return response; end if;
  select count(*),(array_agg(c.id))[1],min(c.starts_at) into valid_count,chosen,chosen_time
    from public.meeting_candidates c join public.groups g on g.id=m.group_id
    where c.meeting_id=mid and c.version=m.version and c.starts_at>t
      and (g.first_verified_at is not null or c.starts_at<=g.deadline);
  if valid_count=1 and (select count(*) from public.meeting_votes
    where candidate_id=chosen and app_private.member(user_id,m.group_id) and app_private.active(user_id))=3
    and (select deposit_min from public.app_config)=3 then
    update public.meetings set status='FUNDING',starts_at=chosen_time where id=mid;
    perform app_private.system_message(m.group_id,'일정이 정해졌어요. 약속 정보를 확인하고 보증금을 예치해 주세요.');
    return response || jsonb_build_object('status','FUNDING');
  end if;
  return response;
end $$;

create function app_private.consent_and_pay(uid uuid, body jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare m public.meetings%rowtype; deposit_status text;
begin
  select * into m from public.meetings where id=(body->>'meetingId')::uuid;
  if not app_private.member(uid,m.group_id) then raise exception '모임 구성원만 약속을 이용할 수 있어요.'; end if;
  if (body->'consent') is distinct from 'true'::jsonb or (body->>'version')::int is distinct from m.version
    then raise exception '최신 약속 정보와 환불 조건을 확인한 뒤 다시 동의해 주세요.'; end if;

  select status into deposit_status from public.deposits where meeting_id=m.id and version=m.version and user_id=uid;
  if deposit_status in ('HELD','REFUNDED') then return jsonb_build_object('id',m.id,'status',deposit_status); end if;
  if m.starts_at <= (case when app_private.mock() then app_private.clock() else clock_timestamp() end)
    then raise exception '보증금을 예치할 수 있는 시간이 지났어요.'; end if;
  if deposit_status is null then
    perform app_private.meetings_action(uid,'attend',body);
  end if;
  return app_private.meetings_action(uid,'pay',body);
end $$;

-- Only one outstanding challenge per user and meeting. Neither this table nor logs retain a coordinate.
create table app_private.checkin_challenges (
  user_id uuid not null references public.private_user_data on delete cascade,
  meeting_id uuid not null references public.meetings on delete cascade,
  version int not null,
  nonce uuid not null default gen_random_uuid(),
  issued_at timestamptz not null,
  expires_at timestamptz not null,
  primary key(user_id,meeting_id)
);
alter table app_private.checkin_challenges enable row level security;

create function app_private.checkin_request(uid uuid, action text, body jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare mid uuid := (body->>'meetingId')::uuid; m jsonb; nonce uuid;
  observed_at timestamptz := clock_timestamp(); issued timestamptz; measured timestamptz; problem text;
begin
  perform app_private.limit_action(uid,'checkin_'||action,8);
  m := app_private.meeting_card(uid,mid);
  if (m->'canCheckIn') is distinct from 'true'::jsonb or (m->>'myDeposit') is distinct from 'HELD' then
    raise exception '지금은 체크인할 수 없어요. 약속 시간과 예치 상태를 확인해 주세요.';
  end if;
  if action='checkin_challenge' then
    insert into app_private.checkin_challenges as c(user_id,meeting_id,version,issued_at,expires_at)
    values(uid,mid,(m->>'version')::int,observed_at,observed_at+interval '2 minutes')
    on conflict(user_id,meeting_id) do update set nonce=excluded.nonce,version=excluded.version,
      issued_at=excluded.issued_at,expires_at=excluded.expires_at
    returning c.nonce into nonce;
    return jsonb_build_object('nonce',nonce,'expiresAt',observed_at+interval '2 minutes');
  end if;

  delete from app_private.checkin_challenges c where c.user_id=uid and c.meeting_id=mid
    and c.version=(m->>'version')::int and c.nonce::text=body->>'nonce' and c.expires_at>=observed_at
    returning issued_at into issued;
  if issued is null then
    return jsonb_build_object('id',mid,'status','RETRY','message','위치 요청이 만료됐어요. 위치를 다시 확인해 주세요.');
  end if;
  -- Catch approved validation errors inside a subtransaction so a failed attempt still consumes the nonce.
  begin
    measured := (body->>'measuredAt')::timestamptz;
    if measured is null or not isfinite(measured) or measured<issued-interval '5 seconds' or measured>observed_at+interval '30 seconds'
      or jsonb_typeof(body->'lat') is distinct from 'number' or jsonb_typeof(body->'lon') is distinct from 'number'
      or jsonb_typeof(body->'accuracy') is distinct from 'number' then
      raise exception '새 위치를 확인해 주세요. 신호가 잘 잡히는 곳에서 다시 시도할 수 있어요.';
    end if;
    -- Device integrity can be verified before this point once trusted providers are provisioned.
    if app_private.mock() then
      body := body || jsonb_build_object('measuredAt',app_private.clock());
    end if;
    return app_private.meetings_action(uid,'checkin',body);
  exception when data_exception then
    problem := '위치를 확인하지 못했어요. 다시 시도해 주세요.';
  when raise_exception then
    get stacked diagnostics problem=message_text;
  end;
  return jsonb_build_object('id',mid,'status','RETRY','message',problem);
end $$;

create or replace function app_private.meeting_card(uid uuid, mid uuid) returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('id',m.id,'groupId',m.group_id,'groupName',g.name,'proposer',m.proposer,'title',m.title,'place',m.place,'address',m.address,
    'lat',extensions.st_y(m.point::extensions.geometry),'lon',extensions.st_x(m.point::extensions.geometry),
    'startsAt',m.starts_at,'status',m.status,'version',m.version,'amount',m.deposit_amount,'closedAt',m.closed_at,
    'now',app_private.clock(),
    'activeMembers',app_private.member_count(m.group_id),
    'heldCount',(select count(*) from public.deposits d where d.meeting_id=m.id and d.version=m.version and d.status='HELD'),
    'minAttendance',c.deposit_min,'payUntil',m.starts_at,
    'fundingOpen',m.status in ('FUNDING','CONFIRMED') and app_private.clock()<m.starts_at and app_private.open_group(m.group_id),
    'selectedCandidateId',(select v.id from public.meeting_candidates v where v.meeting_id=m.id and v.version=m.version and v.starts_at=m.starts_at),
    'checkinOpensAt',m.starts_at-make_interval(mins=>c.checkin_before),
    'checkinClosesAt',m.starts_at+make_interval(mins=>c.checkin_after),
    'cancelUntil',m.starts_at-make_interval(hours=>c.cancellation_hours),
    'canCheckIn',m.status in ('CONFIRMED','VERIFIED') and m.closed_at is null and
      app_private.clock() between m.starts_at-make_interval(mins=>c.checkin_before) and m.starts_at+make_interval(mins=>c.checkin_after)
      and (g.first_verified_at is not null or app_private.clock()<=g.deadline),
    'candidates',coalesce((select jsonb_agg(jsonb_build_object('id',v.id,'startsAt',v.starts_at,
       'eligible',v.starts_at>app_private.clock() and (g.first_verified_at is not null or v.starts_at<=g.deadline),
       'votes',(select count(*) from public.meeting_votes w where w.candidate_id=v.id and app_private.member(w.user_id,m.group_id) and app_private.active(w.user_id)),
       'voted',exists(select 1 from public.meeting_votes w where w.candidate_id=v.id and w.user_id=uid)) order by v.starts_at)
      from public.meeting_candidates v where v.meeting_id=m.id and v.version=m.version),'[]'::jsonb),
    'participants',coalesce((select jsonb_agg(jsonb_build_object('id',p.user_id,'name',pr.nickname,'state',p.state) order by pr.nickname)
      from public.meeting_participants p join public.profiles pr using(user_id) where p.meeting_id=m.id and p.version=m.version),'[]'::jsonb),
    'myDeposit',(select d.status from public.deposits d where d.meeting_id=m.id and d.version=m.version and d.user_id=uid))
  from public.meetings m join public.groups g on g.id=m.group_id cross join public.app_config c
  where m.id=mid and app_private.member(uid,m.group_id)
$$;

create or replace function public.app_command(action text, body jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); t timestamptz; target uuid; gid uuid; mid uuid; did uuid; report_id uuid; loc jsonb; decision text;
begin
  if uid is null then raise exception '로그인이 필요해요.'; end if;
  if length(coalesce(body::text,''))>16000 then raise exception '요청이 너무 길어요.'; end if;
  perform app_private.limit_action(uid,'commands',case when action='send_message' then 120 else 80 end);
  if action in ('accept_invite','decline_invite','leave_group','send_message','mark_read',
      'propose_meeting','revise_meeting','vote','select_candidate','attend','pay','consent_and_pay',
      'cancel_attendance','cancel_meeting','checkin_challenge','checkin','mock_checkin','dispute') then
    -- The shared gate coordinates account changes, moderation and maintenance.
    -- Unrelated groups can advance concurrently. All mutable group actions use the same scope.
    perform pg_advisory_xact_lock_shared(21437,1);
    if action in ('accept_invite','decline_invite','leave_group','send_message','mark_read','propose_meeting') then
      gid := (body->>'groupId')::uuid;
    else
      select group_id into gid from public.meetings where id=(body->>'meetingId')::uuid;
    end if;
    if gid is not null then perform pg_advisory_xact_lock(hashtextextended(gid::text,21437)); end if;
  else
    perform app_private.lock_state();
  end if;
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
  if action not in ('clock') and gid is null then
    update public.profiles set last_active=t where user_id=uid and last_active<t-interval '10 minutes';
  end if;
  if action in ('create_group','invite','accept_invite','decline_invite','leave_group','send_message','mark_read') then
    return app_private.groups_action(uid,action,body);
  end if;
  if action in ('propose_meeting','revise_meeting','vote','select_candidate','attend','pay','cancel_attendance','cancel_meeting','dispute') then
    return app_private.change_meeting(uid,action,body);
  end if;
  if action='consent_and_pay' then return app_private.consent_and_pay(uid,body); end if;
  if action in ('checkin_challenge','checkin') then
    return app_private.checkin_request(uid,action,body);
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
      (mid is not null and not exists(select 1 from public.messages where id=mid and public.can_read_group_message(group_id,author)))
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

revoke execute on function app_private.change_meeting(uuid,text,jsonb),
  app_private.consent_and_pay(uuid,jsonb), app_private.checkin_request(uuid,text,jsonb) from public, anon, authenticated;

-- Realtime carries invalidations only. A fresh authorized RPC provides the viewer-specific details.
create table public.meeting_revisions (
  meeting_id uuid primary key references public.meetings on delete cascade,
  revision bigint not null default 1
);
alter table public.meeting_revisions enable row level security;
grant select on public.meeting_revisions to authenticated;
create function public.can_read_meeting_revision(mid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app_private.active(auth.uid()) and exists(select 1 from public.meetings m
    where m.id=mid and app_private.member(auth.uid(),m.group_id))
$$;
revoke execute on function public.can_read_meeting_revision(uuid) from public, anon;
grant execute on function public.can_read_meeting_revision(uuid) to authenticated;
create policy meeting_revision_read on public.meeting_revisions for select to authenticated
  using(public.can_read_meeting_revision(meeting_id));
alter publication supabase_realtime add table public.meeting_revisions;

create function app_private.bump_meeting_revision() returns trigger language plpgsql set search_path = '' as $$
declare mid uuid;
begin
  if tg_table_name='meetings' then mid := new.id;
  elsif tg_op='DELETE' then mid := old.meeting_id;
  else mid := new.meeting_id;
  end if;
  insert into public.meeting_revisions as r(meeting_id) select m.id from public.meetings m where m.id=mid
    on conflict(meeting_id) do update set revision=r.revision+1;
  return null;
end $$;
revoke execute on function app_private.bump_meeting_revision() from public, anon, authenticated;
create trigger meeting_revision after insert or update on public.meetings
  for each row execute function app_private.bump_meeting_revision();
create trigger vote_revision after insert or delete on public.meeting_votes
  for each row execute function app_private.bump_meeting_revision();
create trigger attendance_revision after insert or update on public.meeting_participants
  for each row execute function app_private.bump_meeting_revision();
create trigger deposit_revision after insert or update of status on public.deposits
  for each row execute function app_private.bump_meeting_revision();
