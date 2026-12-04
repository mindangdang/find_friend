create function app_private.mock_payment(did uuid, request_key text, operation text, fail boolean default false)
returns boolean language plpgsql set search_path = '' as $$
begin
  if not app_private.mock() then raise exception '테스트 결제 환경이 필요해요.'; end if;
  insert into public.payment_transactions(deposit_id,idempotency_key,kind,status,provider,created_at)
  values(did,request_key,operation,case when fail then 'FAILED' else 'SUCCEEDED' end,'mock',app_private.clock())
  on conflict(idempotency_key) do nothing;
  return found;
end $$;

create function app_private.refund(did uuid,actor uuid) returns void language plpgsql set search_path = '' as $$
begin
  update public.deposits set status='REFUNDED' where id=did and status in ('HELD','REFUND_PENDING','UNDER_REVIEW');
  if not found then return; end if;
  if app_private.mock_payment(did,did::text||':refund','REFUND') then
    perform app_private.event(actor,'deposit_refunded',did);
  end if;
end $$;

create function app_private.void_meeting(mid uuid, actor uuid, end_status text) returns void language plpgsql set search_path = '' as $$
declare d record;
begin
  update public.meetings set status=end_status,closed_at=app_private.clock() where id=mid;
  for d in select id from public.deposits where meeting_id=mid and status='HELD' loop
    perform app_private.refund(d.id,actor);
  end loop;
  update public.meeting_participants set state='CANCELLED' where meeting_id=mid and state='ATTENDING';
  update public.groups set status='ACTIVE' where status='MEETING_SCHEDULED' and id=(select group_id from public.meetings where id=mid)
    and not exists(select 1 from public.meetings m where m.group_id=public.groups.id and m.status='CONFIRMED');
end $$;

create function app_private.meetings_action(uid uuid, action text, body jsonb) returns jsonb language plpgsql set search_path = '' as $$
declare gid uuid := (body->>'groupId')::uuid; mid uuid := (body->>'meetingId')::uuid;
  candidate uuid := (body->>'candidateId')::uuid; t timestamptz := app_private.clock(); starts timestamptz;
  g public.groups%rowtype; m public.meetings%rowtype; d public.deposits%rowtype; c public.app_config%rowtype;
  loc extensions.geography; accuracy numeric; measured timestamptz; candidates jsonb := body->'candidates';
  paykey text; used int; new_version int; reason text; first_meeting boolean; payment_failed boolean;
begin
  select * into c from public.app_config;
  if action<>'propose_meeting' then
    select * into m from public.meetings where id=mid;
    gid := m.group_id;
  end if;
  select * into g from public.groups where id=gid;
  if not app_private.member(uid,gid) then raise exception '모임 구성원만 약속을 이용할 수 있어요.'; end if;
  if action in ('propose_meeting','revise_meeting','vote','select_candidate','attend','pay') and not app_private.open_group(gid)
    then raise exception '활성 모임에서만 약속을 진행할 수 있어요.'; end if;
  if action in ('propose_meeting','revise_meeting') then
    if jsonb_typeof(candidates) is distinct from 'array' or jsonb_array_length(candidates) not between 1 and 8
      then raise exception '일정 후보를 1~8개 입력해 주세요.'; end if;
    if exists(select 1 from jsonb_array_elements_text(candidates) s where s is null or s::timestamptz <=t
       or (g.first_verified_at is null and s::timestamptz > g.deadline)) then raise exception '첫 만남 기한과 후보 시간을 확인해 주세요.'; end if;
    loc := app_private.points((body->>'lon')::double precision,(body->>'lat')::double precision);
    if action='revise_meeting' then
      if m.proposer is distinct from uid or m.status not in ('VOTING','FUNDING','CONFIRMED')
        or (m.starts_at is not null and m.starts_at <=t) then raise exception '변경할 수 없는 약속이에요.'; end if;
      perform app_private.void_meeting(mid,uid,'CANCELLED');
      update public.meetings set title=trim(body->>'title'),place=trim(body->>'place'),address=trim(body->>'address'),
        point=loc,version=version+1,status='VOTING',starts_at=null,closed_at=null where id=mid returning version into new_version;
    else
      insert into public.meetings(group_id,proposer,title,place,address,point,created_at,deposit_amount)
      values(gid,uid,trim(body->>'title'),trim(body->>'place'),trim(body->>'address'),loc,t,c.deposit_amount)
      returning id,version into mid,new_version;
    end if;
    insert into public.meeting_candidates(meeting_id,version,starts_at)
    select mid,new_version,s::timestamptz from jsonb_array_elements_text(candidates) s group by s::timestamptz;
    perform app_private.system_message(gid,case when action='revise_meeting' then '약속이 변경됐어요. 새 일정에 다시 투표해 주세요.' else '새 약속 후보가 올라왔어요. 가능한 일정에 투표해 주세요.' end);
    perform app_private.event(uid,'meeting_proposed',mid);
  elsif action='vote' then
    if m.status<>'VOTING' or not exists(select 1 from public.meeting_candidates where meeting_id=mid and id=candidate and version=m.version and starts_at>t)
      then raise exception '투표할 수 없는 일정이에요.'; end if;
    if coalesce((body->>'remove')::boolean,false) then
      delete from public.meeting_votes where candidate_id=candidate and user_id=uid;
    else
      insert into public.meeting_votes values(mid,candidate,uid) on conflict do nothing;
    end if;
  elsif action='select_candidate' then
    select starts_at into starts from public.meeting_candidates where meeting_id=mid and id=candidate and version=m.version;
    if m.proposer is distinct from uid or m.status<>'VOTING' or starts is null or starts<=t or
      (select count(*) from public.meeting_votes v where v.candidate_id=candidate and app_private.member(v.user_id,gid) and app_private.active(v.user_id))<c.deposit_min
      then raise exception '최소 3명이 선택한 미래 일정을 제안자만 확정 절차로 넘길 수 있어요.'; end if;
    update public.meetings set status='FUNDING',starts_at=starts where id=mid;
    perform app_private.system_message(gid,'약속 후보가 정해졌어요. 참석을 신청하고 테스트 보증금을 예치해 주세요.');
  elsif action='attend' then
    if m.status not in ('FUNDING','CONFIRMED') or m.starts_at<=t then raise exception '참석을 신청할 수 없는 약속이에요.'; end if;
    insert into public.meeting_participants values(mid,uid,m.version,'ATTENDING') on conflict do nothing;
    insert into public.deposits(meeting_id,user_id,version,amount,status)
    values(mid,uid,m.version,m.deposit_amount,'UNPAID') on conflict do nothing;
  elsif action='pay' then
    if not app_private.mock() then raise exception '테스트 결제 환경이 필요해요.'; end if;
    select * into d from public.deposits where meeting_id=mid and user_id=uid and version=m.version;
    if d.status in ('HELD','REFUNDED') then return jsonb_build_object('id',mid,'status',d.status); end if;
    if d.status is null or d.status not in ('UNPAID','FAILED') or m.status not in ('FUNDING','CONFIRMED') or m.starts_at<=t
      then raise exception '보증금을 예치할 수 없는 약속이에요.'; end if;
    paykey := d.id::text||':pay:'||((body->>'key')::uuid)::text;
    if paykey is null then raise exception '결제 요청 식별자가 필요해요.'; end if;
    payment_failed := coalesce((body->>'fail')::boolean,false);
    if not app_private.mock_payment(d.id,paykey,'PAY',payment_failed) then return jsonb_build_object('id',mid,'status',d.status); end if;
    if payment_failed then
      update public.deposits set status='FAILED' where id=d.id;
      perform app_private.event(uid,'deposit_failed',d.id);
      return jsonb_build_object('id',mid,'status','FAILED');
    end if;
    update public.deposits set status='HELD' where id=d.id;
    perform app_private.event(uid,'deposit_held',d.id);
    select count(*) into used from public.deposits where meeting_id=mid and version=m.version and status='HELD';
    if m.status='FUNDING' and used>=c.deposit_min then
      update public.meetings set status='CONFIRMED' where id=mid;
      update public.groups set status='MEETING_SCHEDULED' where id=gid and first_verified_at is null;
      perform app_private.system_message(gid,'최소 예치 인원이 모였어요. 약속이 확정됐습니다.');
      perform app_private.event(uid,'meeting_confirmed',mid);
      insert into public.notifications(user_id,title,body,path,created_at)
      select p.user_id,'약속 확정',m.title,'/meeting/'||mid,t from public.group_members p where p.group_id=gid and p.left_at is null;
    end if;
    return jsonb_build_object('id',mid,'status','HELD');
  elsif action='cancel_attendance' then
    select * into d from public.deposits where meeting_id=mid and user_id=uid and version=m.version;
    if not exists(select 1 from public.meeting_participants where meeting_id=mid and user_id=uid and version=m.version and state='ATTENDING')
      or m.status not in ('FUNDING','CONFIRMED') or t>=m.starts_at then raise exception '취소할 수 없는 참석 상태예요.'; end if;
    if d.status='HELD' and m.starts_at-t < make_interval(hours=>c.cancellation_hours) then
      update public.deposits set status='UNDER_REVIEW' where id=d.id;
      update public.meeting_participants set state='REVIEW' where meeting_id=mid and user_id=uid and version=m.version;
      perform app_private.event(uid,'deposit_review',d.id);
    else
      perform app_private.refund(d.id,uid);
      update public.meeting_participants set state='CANCELLED' where meeting_id=mid and user_id=uid and version=m.version;
    end if;
    if m.status='CONFIRMED' and (select count(*) from public.deposits where meeting_id=mid and version=m.version and status='HELD')<c.deposit_min then
      perform app_private.void_meeting(mid,uid,'CANCELLED');
    end if;
  elsif action='cancel_meeting' then
    if m.proposer is distinct from uid or m.status not in ('VOTING','FUNDING','CONFIRMED')
      or (m.starts_at is not null and m.starts_at<=t) then raise exception '취소할 수 없는 약속이에요.'; end if;
    perform app_private.void_meeting(mid,uid,'CANCELLED');
  elsif action='checkin' then
    if exists(select 1 from public.meeting_checkins where meeting_id=mid and version=m.version and user_id=uid)
      then return jsonb_build_object('id',mid,'status','CHECKED_IN'); end if;
    if m.status not in ('CONFIRMED','VERIFIED') or m.closed_at is not null or t < m.starts_at-make_interval(mins=>c.checkin_before)
      or t > m.starts_at+make_interval(mins=>c.checkin_after) then raise exception '지금은 체크인 가능한 시간이 아니에요.'; end if;
    select * into d from public.deposits where meeting_id=mid and user_id=uid and version=m.version;
    if d.status is distinct from 'HELD' then raise exception '보증금을 예치한 참석자만 체크인할 수 있어요.'; end if;
    accuracy := (body->>'accuracy')::numeric;
    measured := (body->>'measuredAt')::timestamptz;
    if accuracy is null or accuracy<0 or accuracy>c.accuracy_m or measured is null or measured<t-interval '2 minutes' or measured>t+interval '30 seconds'
      or coalesce((body->>'mocked')::boolean,false) then raise exception '위치 정확도를 높인 뒤 다시 시도해 주세요.'; end if;
    loc := app_private.points((body->>'lon')::double precision,(body->>'lat')::double precision);
    if not extensions.st_dwithin(loc,m.point,c.radius_m) then raise exception '약속 장소 근처에서 다시 시도해 주세요.'; end if;
    if g.first_verified_at is null and t>g.deadline then raise exception '모임의 첫 만남 기한이 지났어요.'; end if;
    insert into public.meeting_checkins(meeting_id,user_id,version,checked_at) values(mid,uid,m.version,t);
    update public.meeting_participants set state='CHECKED_IN' where meeting_id=mid and user_id=uid and version=m.version;
    perform app_private.event(uid,'checkin_completed',mid);
    perform app_private.refund(d.id,uid);
    select count(*) into used from public.meeting_checkins where meeting_id=mid and version=m.version and status='CHECKED_IN'
      and checked_at between t-make_interval(mins=>c.overlap_minutes) and t;
    if used>=c.checkin_min and m.verified_at is null then
      first_meeting := g.first_verified_at is null;
      update public.meetings set status='VERIFIED',verified_at=t where id=mid;
      update public.groups set status='VERIFIED',first_verified_at=coalesce(first_verified_at,t) where id=gid;
      perform app_private.system_message(gid,'세 명 이상이 체크인해 오프라인 만남 인증을 완료했어요.');
      perform app_private.event(uid,case when first_meeting then 'first_meeting_completed' else 'repeat_meeting_completed' end,mid);
    end if;
    return jsonb_build_object('id',mid,'status','CHECKED_IN');
  elsif action='dispute' then
    select * into d from public.deposits where meeting_id=mid and user_id=uid and version=(body->>'version')::int;
    reason := trim(body->>'reason');
    if d.status is distinct from 'UNDER_REVIEW' or reason is null or length(reason) not between 1 and 500
      then raise exception '심사 중인 보증금과 이의제기 사유를 확인해 주세요.'; end if;
    insert into public.disputes(deposit_id,user_id,reason,created_at) values(d.id,uid,reason,t) on conflict(deposit_id) do nothing;
  end if;
  return jsonb_build_object('id',mid);
end $$;

create function app_private.meeting_card(uid uuid, mid uuid) returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('id',m.id,'groupId',m.group_id,'groupName',g.name,'proposer',m.proposer,'title',m.title,'place',m.place,'address',m.address,
    'lat',extensions.st_y(m.point::extensions.geometry),'lon',extensions.st_x(m.point::extensions.geometry),
    'startsAt',m.starts_at,'status',m.status,'version',m.version,'amount',m.deposit_amount,'closedAt',m.closed_at,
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

create function app_private.maintenance() returns void language plpgsql set search_path = '' as $$
declare job record; deposit record; t timestamptz := app_private.clock(); c public.app_config%rowtype;
begin
  perform app_private.lock_state();
  select * into c from public.app_config;
  for job in update public.groups set status='EXPIRED' where status in ('ACTIVE','MEETING_SCHEDULED','FORMING') and deadline<=t and first_verified_at is null returning id loop
    perform app_private.event(null,'group_expired',job.id);
    perform app_private.system_message(job.id,'첫 만남 기간이 끝나 모임이 만료됐어요. 이전 기록을 볼 수 있어요.');
    for deposit in select id from public.meetings where group_id=job.id and status in ('VOTING','FUNDING','CONFIRMED')
      and (starts_at is null or starts_at>t) loop
      perform app_private.void_meeting(deposit.id,null,'CANCELLED');
    end loop;
  end loop;
  for job in select * from public.meetings where closed_at is null and status in ('VOTING','FUNDING','CONFIRMED','VERIFIED') and (
    (status='VOTING' and not exists(select 1 from public.meeting_candidates v where v.meeting_id=meetings.id and v.version=meetings.version and v.starts_at>t))
    or (status='FUNDING' and starts_at<=t) or (status in ('CONFIRMED','VERIFIED') and (starts_at+make_interval(mins=>c.checkin_after)<t
      or exists(select 1 from public.groups g where g.id=meetings.group_id and g.status='EXPIRED')))) loop
    if job.status in ('VOTING','FUNDING') then
      perform app_private.void_meeting(job.id,null,'CANCELLED');
    else
      for deposit in update public.deposits set status='UNDER_REVIEW' where meeting_id=job.id and version=job.version and status='HELD' returning id,user_id loop
        update public.meeting_participants set state='REVIEW' where meeting_id=job.id and version=job.version and user_id=deposit.user_id;
        perform app_private.event(null,'deposit_review',deposit.id);
      end loop;
      update public.meeting_participants set state='CANCELLED' where meeting_id=job.id and version=job.version and state='ATTENDING';
      update public.meetings set status=case when verified_at is not null then 'VERIFIED' else 'CLOSED' end,closed_at=t where id=job.id;
      update public.groups set status='ACTIVE' where id=job.group_id and status='MEETING_SCHEDULED'
        and not exists(select 1 from public.meetings where group_id=job.group_id and status='CONFIRMED');
    end if;
  end loop;
end $$;
select cron.schedule('dongne-maintenance','* * * * *','select app_private.maintenance()');
