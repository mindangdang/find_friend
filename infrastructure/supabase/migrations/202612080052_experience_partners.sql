-- Partner permissions live beside the experience records and are checked for each operation.
create table app_private.v82_partners (
  id uuid primary key default gen_random_uuid(),
  kind text not null check(kind in ('FACILITY','HOST')),
  status text not null default 'PENDING' check(status in ('PENDING','NEEDS_CHANGES','APPROVED','SUSPENDED','REVOKED','ENDED')),
  name text not null check(length(btrim(name)) between 2 and 80),
  region text not null check(length(btrim(region)) between 2 and 80),
  introduction text not null check(length(btrim(introduction)) between 5 and 1000),
  contact text not null check(length(btrim(contact)) between 5 and 200),
  applicant uuid references public.profiles on delete set null,
  fixture boolean not null default false,
  review_note text not null default '' check(length(review_note)<=500),
  created_at timestamptz not null default now()
);
create table app_private.v82_partner_members (
  partner uuid references app_private.v82_partners,
  uid uuid references public.profiles on delete cascade,
  role text not null check(role in ('ADMIN','OPERATOR','INSTRUCTOR')),
  primary key(partner,uid)
);
create index v82_partner_member_scope on app_private.v82_partner_members(uid,partner);
create table app_private.v82_partner_audit (
  id bigint generated always as identity primary key,
  partner uuid not null references app_private.v82_partners,
  actor uuid references public.profiles on delete set null,
  subject uuid references public.profiles on delete set null,
  event text not null,
  detail text,
  created_at timestamptz not null default now()
);
alter table app_private.v82_partners enable row level security;
alter table app_private.v82_partner_members enable row level security;
alter table app_private.v82_partner_audit enable row level security;
revoke all on app_private.v82_partners,app_private.v82_partner_members,app_private.v82_partner_audit from public,anon,authenticated;

alter table app_private.experience_programs add column partner uuid references app_private.v82_partners;
create index experience_partner_programs on app_private.experience_programs(partner) where partner is not null;
alter table app_private.experience_cohorts
  add column format text check(format in ('TRIAL','EXISTING','NEW_COHORT','DROP_IN','FOLLOWUP')),
  add column admission text check(admission in ('IMMEDIATE','APPROVAL','PAYMENT','APPROVAL_PAYMENT','AFTER_TRIAL','INVITE')),
  add constraint experience_admission_terms check(
    (source is not null and coalesce(admission,'AFTER_TRIAL')='AFTER_TRIAL')
    or (source is null and (admission is null or admission='INVITE'
      or admission in ('APPROVAL','IMMEDIATE') and price=0 or admission in ('PAYMENT','APPROVAL_PAYMENT') and price>0)));
do $$
declare constraint_name text;
begin
  select conname into strict constraint_name from pg_catalog.pg_constraint
    where conrelid='app_private.experience_cohorts'::regclass
      and pg_catalog.pg_get_constraintdef(oid) like '%(source IS NULL)%'
      and conname<>'experience_admission_terms';
  execute format('alter table app_private.experience_cohorts drop constraint %I',constraint_name);
end $$;
alter table app_private.experience_cohorts add constraint experience_cohort_format check(
  (kind='TRIAL' and source is null and coalesce(format,'TRIAL') in ('TRIAL','DROP_IN')) or
  (kind='SEASON' and (source is not null and coalesce(format,'FOLLOWUP')='FOLLOWUP'
    or source is null and format is not null and format in ('EXISTING','NEW_COHORT'))));
alter table app_private.experience_members drop constraint experience_members_state_check,
  add constraint experience_members_state_check check (state in
    ('OFFERED','WAITING_TERMS','PAYMENT_PENDING','CONFIRMED','CANCELLED','APPROVAL_PENDING','REJECTED'));

create function app_private.v82_partner_role(who uuid,pid uuid) returns text
language sql stable set search_path='' as $$
  select case when not coalesce(app_private.active(who),false) then null
    when pid is null and app_private.is_admin(who) then 'PLATFORM'
    else (select case when app_private.is_admin(who) then 'PLATFORM' when p.status='APPROVED' then m.role end
      from app_private.v82_partners p left join app_private.v82_partner_members m on m.partner=p.id and m.uid=who
      where p.id=pid and (not p.fixture or app_private.mock())) end
$$;

create function app_private.v82_partner_public(pid uuid) returns boolean
language sql stable set search_path='' as $$
  select pid is null or exists(select 1 from app_private.v82_partners where id=pid and status='APPROVED'
    and (not fixture or app_private.mock()))
$$;

create function app_private.v82_partner_view(p app_private.v82_partners,who uuid) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('id',p.id,'kind',p.kind,'status',p.status,'name',p.name,
    'region',p.region,'introduction',p.introduction,'reviewNote',p.review_note,
    'role',app_private.v82_partner_role(who,p.id),
    'contact',case when p.applicant=who or app_private.v82_partner_role(who,p.id) in ('PLATFORM','ADMIN') then p.contact end,
    'members',coalesce((select jsonb_agg(jsonb_build_object('id',m.uid,'nickname',q.nickname,'role',m.role) order by q.nickname)
      from app_private.v82_partner_members m join public.profiles q on q.user_id=m.uid
      where m.partner=p.id and app_private.v82_partner_role(who,p.id) in ('PLATFORM','ADMIN')),'[]'))
$$;

create function public.experience_partner(action text,body jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare who uuid:=auth.uid(); pid uuid:=(body->>'id')::uuid; p app_private.v82_partners;
  target uuid:=(body->>'user')::uuid; new_role text:=body->>'role'; next_status text:=body->>'status'; actor_role text;
begin
  if not coalesce(app_private.active(who),false) then raise exception '가입 및 인증을 완료해 주세요.'; end if;
  if jsonb_typeof(body) is distinct from 'object' or length(body::text)>3000 then raise exception '공급자 요청을 확인해 주세요.'; end if;
  if action='list' then
    return coalesce((select jsonb_agg(app_private.v82_partner_view(x,who) order by x.created_at desc)
      from (select p0.* from app_private.v82_partners p0 where (not p0.fixture or app_private.mock())
        and (p0.applicant=who or app_private.v82_partner_role(who,p0.id) is not null)
        order by p0.created_at desc limit 80) x),'[]');
  end if;
  perform app_private.lock_state();
  perform app_private.limit_action(who,'experience_partner',30);
  if action='apply' then
    if exists(select 1 from app_private.v82_partners where applicant=who
      and kind=body->>'kind' and status in ('PENDING','NEEDS_CHANGES')) then
      raise exception '이미 검토 중인 같은 유형의 신청이 있어요.';
    end if;
    insert into app_private.v82_partners(kind,name,region,introduction,contact,applicant,fixture)
      values(body->>'kind',btrim(body->>'name'),btrim(body->>'region'),btrim(body->>'introduction'),
        btrim(body->>'contact'),who,app_private.mock()) returning * into p;
    insert into app_private.v82_partner_audit(partner,actor,event) values(p.id,who,'applied');
    return app_private.v82_partner_view(p,who);
  end if;
  select * into p from app_private.v82_partners where id=pid and (not fixture or app_private.mock());
  if not found then raise exception '공급자를 확인해 주세요.'; end if;
  actor_role:=app_private.v82_partner_role(who,p.id);
  if action='review' and actor_role='PLATFORM' then
    if not coalesce((p.status,next_status) in (
      ('PENDING','APPROVED'),('PENDING','NEEDS_CHANGES'),('PENDING','REVOKED'),
      ('NEEDS_CHANGES','REVOKED'),('APPROVED','SUSPENDED'),('APPROVED','REVOKED'),('APPROVED','ENDED'),
      ('SUSPENDED','APPROVED'),('SUSPENDED','REVOKED'),('SUSPENDED','ENDED')),false)
      or next_status<>'APPROVED' and length(btrim(coalesce(body->>'note','')))<2
      or next_status='APPROVED' and not coalesce(app_private.active(p.applicant),false) then
      raise exception '공급자 상태와 검토 사유를 확인해 주세요.';
    end if;
    update app_private.v82_partners set status=next_status,review_note=coalesce(btrim(body->>'note'),'')
      where id=p.id returning * into p;
    if next_status='APPROVED' and not exists(select 1 from app_private.v82_partner_members where partner=p.id and role='ADMIN') then
      insert into app_private.v82_partner_members values(p.id,p.applicant,'ADMIN')
        on conflict(partner,uid) do update set role='ADMIN';
    end if;
    insert into app_private.v82_partner_audit(partner,actor,event,detail) values(p.id,who,'review',next_status);
  elsif action='resubmit' and p.applicant=who and p.status='NEEDS_CHANGES' then
    update app_private.v82_partners set status='PENDING',name=btrim(body->>'name'),region=btrim(body->>'region'),
      introduction=btrim(body->>'introduction'),contact=btrim(body->>'contact') where id=p.id returning * into p;
    insert into app_private.v82_partner_audit(partner,actor,event) values(p.id,who,'resubmitted');
  elsif action='profile' and actor_role in ('PLATFORM','ADMIN') and p.status='APPROVED' then
    update app_private.v82_partners set introduction=btrim(body->>'introduction'),contact=btrim(body->>'contact')
      where id=p.id returning * into p;
    insert into app_private.v82_partner_audit(partner,actor,event) values(p.id,who,'profile_updated');
  elsif action='member' and actor_role in ('PLATFORM','ADMIN') and p.status='APPROVED' then
    if target is null or (new_role is not null and (new_role not in ('ADMIN','OPERATOR','INSTRUCTOR')
      or not coalesce(app_private.active(target),false))) then raise exception '운영 계정과 역할을 확인해 주세요.'; end if;
    if new_role is distinct from 'ADMIN' and not exists(
      select 1 from app_private.v82_partner_members where partner=p.id and uid<>target and role='ADMIN') then
      raise exception '담당 관리자가 한 명 이상 필요해요.';
    end if;
    if new_role is null then
      delete from app_private.v82_partner_members where partner=p.id and uid=target;
    else
      insert into app_private.v82_partner_members values(p.id,target,new_role)
        on conflict(partner,uid) do update set role=excluded.role;
    end if;
    if found then
      insert into app_private.v82_partner_audit(partner,actor,subject,event,detail) values(p.id,who,target,'role_changed',new_role);
    end if;
  else
    raise exception '공급자 관리 권한이 없어요.';
  end if;
  return app_private.v82_partner_view(p,who);
end $$;
revoke all on function public.experience_partner(text,jsonb) from public,anon,authenticated;
grant execute on function public.experience_partner(text,jsonb) to authenticated;

create function app_private.v82_admission(c app_private.experience_cohorts) returns text
language sql immutable set search_path='' as $$
  select coalesce(c.admission,case when c.source is not null then 'AFTER_TRIAL'
    when c.price>0 then 'PAYMENT' else 'IMMEDIATE' end)
$$;
create or replace function app_private.experience_state(m app_private.experience_members) returns text
language sql stable set search_path='' as $$
  select case when m.state in ('PAYMENT_PENDING','APPROVAL_PENDING','OFFERED') and m.hold_until<=app_private.clock() then 'EXPIRED' else m.state end
$$;

create or replace function app_private.experience_public(c app_private.experience_cohorts) returns boolean
language sql stable set search_path='' as $$
  select c.source is null and coalesce(c.admission,'IMMEDIATE')<>'INVITE' and c.status in ('RECRUITING','CLOSED','COMPLETED')
    and c.opens_at<=app_private.clock() and exists(select 1 from app_private.experience_programs p
      where p.id=c.program and app_private.v82_partner_public(p.partner) and (not p.fixture or app_private.mock()))
$$;

create or replace function app_private.experience_preview(cid uuid, viewer uuid, who uuid) returns boolean
language sql stable set search_path='' as $$
  select app_private.experience_pair(viewer,who) and exists(
    select 1 from app_private.experience_cohorts c join app_private.experience_members m on m.cohort=c.id
    join app_private.experience_programs p on p.id=c.program and app_private.v82_partner_public(p.partner) and (not p.fixture or app_private.mock())
    where c.id=cid and m.uid=who and m.preview and m.agreed=c.version and m.state='CONFIRMED'
      and c.experiment<>'A' and (app_private.experience_public(c) or exists(
        select 1 from app_private.experience_members self where self.cohort=c.id and self.uid=viewer
          and self.state in ('OFFERED','WAITING_TERMS','PAYMENT_PENDING','CONFIRMED'))))
$$;

create or replace function app_private.experience_card(c app_private.experience_cohorts) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('id',c.id,'kind',c.kind,'status',c.status,'activity',p.activity,'title',p.title,
    'format',coalesce(c.format,case when c.source is null then 'TRIAL' else 'FOLLOWUP' end),
    'admission',app_private.v82_admission(c),'partnerName',(select name from app_private.v82_partners where id=p.partner),
    'partnerId',case when app_private.v82_partner_public(p.partner) then p.partner end,
    'region',p.region,'price',c.price,'fixture',p.fixture,'opensAt',c.opens_at,'closesAt',c.closes_at,
    'startsAt',(select min(starts_at) from app_private.experience_sessions where cohort=c.id),
    'available',app_private.v82_partner_public(p.partner) and c.status='RECRUITING' and app_private.clock()>=c.opens_at and app_private.clock()<c.closes_at
      and c.capacity>(select count(*) from app_private.experience_members m where m.cohort=c.id
        and app_private.experience_state(m) in ('CONFIRMED','PAYMENT_PENDING','OFFERED','WAITING_TERMS')))
  from app_private.experience_programs p where p.id=c.program
$$;

create or replace function app_private.experience_detail(c app_private.experience_cohorts, viewer uuid, operator boolean) returns jsonb
language sql stable set search_path='' as $$
  select app_private.experience_card(c)||jsonb_build_object(
    'description',p.description,'venue',p.venue,'instructor',p.instructor,'host',p.host,
    'partnerIntroduction',(select introduction from app_private.v82_partners where id=p.partner and status='APPROVED'),
    'difficulty',p.difficulty,'requirements',p.requirements,'policy',p.policy,'safety',p.safety,
    'minimum',c.minimum,'capacity',c.capacity,'version',c.version,'programVersion',p.version,'programId',p.id,
    'source',c.source,'cost',case when operator then c.cost end,'experiment',case when operator then c.experiment end,
    'announcement',case when operator or m.state in ('CONFIRMED','WAITING_TERMS','PAYMENT_PENDING') then c.announcement else '' end,'paymentNotice',case when operator or m.state='PAYMENT_PENDING'
      and m.hold_until>app_private.clock() and m.agreed=c.version then c.payment_notice end,
    'membership',case when m.uid is not null then jsonb_build_object('state',app_private.experience_state(m),
      'payment',app_private.experience_payment(c.id,viewer),'preview',m.preview,'agreed',m.agreed=c.version,
      'holdUntil',m.hold_until,'dependency',case when m.requires is not null then exists(
        select 1 from app_private.experience_members r where r.cohort=c.id and r.uid=m.requires
          and r.state='CONFIRMED' and r.agreed=c.version and app_private.experience_pair(viewer,r.uid)) end) end,
    'sessions',coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'startsAt',s.starts_at,'endsAt',s.ends_at,'agenda',s.agenda,
      'attendance',a.source,'ended',s.ends_at<=app_private.clock(),
      'checkInOpen',app_private.clock() between s.starts_at-interval '15 minutes' and s.ends_at+interval '1 hour') order by s.starts_at)
      from app_private.experience_sessions s left join app_private.experience_attendance a on a.session=s.id and a.uid=viewer
      where s.cohort=c.id),'[]'),
    'people',coalesce((select jsonb_agg(jsonb_build_object('id',q.user_id,'nickname',q.nickname,'photo',q.photo_path,
      'bio',q.bio,'selected',exists(select 1 from app_private.experience_choices x
        where (x.scope,x.phase,x.owner,x.peer)=(c.id,'BEFORE',viewer,q.user_id)),
      'mutual',app_private.experience_preview(c.id,q.user_id,viewer)
        and app_private.experience_mutual(c.id,'BEFORE',viewer,q.user_id)) order by q.nickname,q.user_id)
      from public.profiles q join app_private.experience_members r on r.uid=q.user_id and r.cohort=c.id
      where app_private.experience_preview(c.id,viewer,q.user_id)),'[]'))
  from app_private.experience_programs p left join app_private.experience_members m on m.cohort=c.id and m.uid=viewer
  where p.id=c.program
$$;

-- Instructors can verify attendance without access to applications, finance or preferences.
create function app_private.v82_operations_view(c app_private.experience_cohorts,who uuid) returns jsonb
language sql stable set search_path='' as $$
  select case when app_private.v82_partner_role(who,p.partner)='INSTRUCTOR' then
    app_private.experience_detail(c,who,false)||jsonb_build_object('operatorRole','INSTRUCTOR','roster',
      coalesce((select jsonb_agg(jsonb_build_object('id',m.uid,'nickname',q.nickname,'state','CONFIRMED',
        'payment','NONE','attendance',coalesce((select jsonb_object_agg(a.session,a.source)
          from app_private.experience_attendance a join app_private.experience_sessions s on s.id=a.session
          where s.cohort=c.id and a.uid=m.uid),'{}')) order by q.nickname)
        from app_private.experience_members m join public.profiles q on q.user_id=m.uid
        where m.cohort=c.id and m.state='CONFIRMED' and m.agreed=c.version),'[]'),
        'metrics',null,'demand','[]'::jsonb,'audit','[]'::jsonb)
    else app_private.experience_dashboard(c,who)||jsonb_build_object('operatorRole',app_private.v82_partner_role(who,p.partner)) end
  from app_private.experience_programs p where p.id=c.program
$$;
create or replace function app_private.experience_settle(c app_private.experience_cohorts,who uuid) returns void
language plpgsql set search_path='' as $$
declare m app_private.experience_members; r app_private.experience_members; target uuid;
begin
  select * into m from app_private.experience_members where cohort=c.id and uid=who;
  if m.agreed is distinct from c.version or m.state not in ('WAITING_TERMS','PAYMENT_PENDING')
    or (c.price>0 and (app_private.experience_payment(c.id,who)<>'COLLECTED' or m.hold_until<=app_private.clock()))
    then return; end if;
  if m.requires is not null then
    select * into r from app_private.experience_members where cohort=c.id and uid=m.requires;
    if not app_private.experience_pair(who,r.uid) or not exists(
      select 1 from app_private.experience_sessions ss where ss.cohort=c.source
        and app_private.experience_shared(ss.id,who,r.uid)
        and app_private.experience_mutual(ss.id,'AFTER',who,r.uid)) then raise exception '공동 참여 조건을 다시 확인해 주세요.'; end if;
    if r.agreed is distinct from c.version or r.state not in ('WAITING_TERMS','PAYMENT_PENDING','CONFIRMED')
      or r.requires is not null and r.requires<>who
      or (c.price>0 and app_private.experience_payment(c.id,r.uid)<>'COLLECTED')
      or (r.state='PAYMENT_PENDING' and r.hold_until<=app_private.clock()) then return; end if;
  end if;
  for target in
    select uid from app_private.experience_members where cohort=c.id and state not in ('CONFIRMED','CANCELLED')
      and (uid=who or uid=m.requires or (requires=who and agreed=c.version
        and exists(select 1 from app_private.experience_sessions ss where ss.cohort=c.source
          and app_private.experience_shared(ss.id,uid,who)
          and app_private.experience_mutual(ss.id,'AFTER',uid,who))
        and (c.price=0 or app_private.experience_payment(c.id,uid)='COLLECTED') and
          (hold_until is null or hold_until>app_private.clock())))
  loop
    perform app_private.experience_check_seat(c,target);
    update app_private.experience_members set state='CONFIRMED',hold_until=null where cohort=c.id and uid=target;
    perform app_private.experience_record(c.id,target,'confirmed');
  end loop;
end $$;

create or replace function app_private.experience_participation(action text,body jsonb,who uuid) returns jsonb
language plpgsql set search_path='' as $$
declare c app_private.experience_cohorts; m app_private.experience_members; s app_private.experience_sessions;
  cid uuid:=(body->>'id')::uuid; target_peer uuid:=(body->>'peer')::uuid; scope_id uuid; stage text;
  admission_mode text; choice_mode text:=body->>'mode'; seen_at timestamptz:=app_private.clock(); enabled boolean;
begin
  if action='wish' then
    if not exists(select 1 from app_private.intent_activities where id=body->>'activity' and active)
      then raise exception '활동 카탈로그에서 골라 주세요.'; end if;
    if (select count(*) from app_private.experience_wishes where uid=who)>=20 then raise exception '희망 활동은 20개까지 저장할 수 있어요.'; end if;
    insert into app_private.experience_wishes values(who,body->>'activity',btrim(body->>'region')) on conflict do nothing;
    return 'true';
  end if;

  if action in ('after_choice','preference','skip_preference','feedback','self_attendance') then
    select * into s from app_private.experience_sessions where id=cid;
    if not found then raise exception '일정을 확인해 주세요.'; end if;
    cid:=s.cohort;
  end if;
  select * into c from app_private.experience_cohorts where id=cid;
  if not found or not exists(select 1 from app_private.experience_programs p where p.id=c.program
    and (not p.fixture or app_private.mock())) then raise exception '프로그램을 확인해 주세요.'; end if;
  admission_mode:=app_private.v82_admission(c);
  select * into m from app_private.experience_members where cohort=cid and uid=who;
  if action in ('apply','accept','independent','preview','before_choice','after_choice') and not exists(
    select 1 from app_private.experience_programs p where p.id=c.program and app_private.v82_partner_public(p.partner)
  ) then raise exception '현재 신청이나 공개가 중지된 프로그램이에요.'; end if;

  if action='cancel' then
    if m.uid is null then raise exception '신청 내역을 확인해 주세요.'; end if;
    if exists(select 1 from app_private.experience_sessions x where x.cohort=c.id and x.starts_at<=seen_at) then
      raise exception '프로그램 시작 후 취소는 운영자에게 문의해 주세요.';
    end if;
    perform app_private.experience_cancel_member(cid,who,who);
  elsif action in ('apply','accept','independent') then
    if c.status<>'RECRUITING' or seen_at<c.opens_at or seen_at>=c.closes_at
      or not exists(select 1 from app_private.experience_sessions where cohort=cid)
      or c.version is distinct from (body->>'version')::int then raise exception '모집 상태와 변경된 조건을 확인해 주세요.'; end if;
    if m.agreed=c.version and app_private.experience_state(m) in ('CONFIRMED','PAYMENT_PENDING','WAITING_TERMS','APPROVAL_PENDING')
      then return app_private.experience_detail(c,who,false); end if;
    if not ((action='apply' and c.source is null and admission_mode not in ('INVITE','AFTER_TRIAL'))
      or (action='accept' and admission_mode in ('AFTER_TRIAL','INVITE')
        and coalesce(app_private.experience_state(m) in ('OFFERED','WAITING_TERMS','PAYMENT_PENDING'),false))
      or (action='independent' and c.source is not null and coalesce(m.state='CANCELLED' and m.requires is not null,false)))
      then raise exception '참가 제안을 확인해 주세요.'; end if;
    if app_private.experience_state(m)='EXPIRED' and app_private.experience_payment(cid,who)='COLLECTED'
      then raise exception '결제 기한이 만료됐어요. 운영자에게 환불을 문의해 주세요.'; end if;
    if app_private.experience_payment(cid,who)='REFUND_PENDING' then raise exception '환불 확인 후 다시 참여할 수 있어요.'; end if;
    if admission_mode in ('APPROVAL','APPROVAL_PAYMENT') then
      perform app_private.experience_check_seat(c,who);
      insert into app_private.experience_members(cohort,uid,state,agreed,hold_until,experiment)
        values(cid,who,'APPROVAL_PENDING',c.version,c.closes_at,c.experiment)
        on conflict(cohort,uid) do update set state=excluded.state,agreed=excluded.agreed,hold_until=excluded.hold_until;
      perform app_private.experience_record(cid,who,'approval_requested');
      return app_private.experience_detail(c,who,false);
    end if;
    if (select count(*) from app_private.experience_members x where x.cohort=cid and x.uid<>who
      and app_private.experience_state(x) in ('CONFIRMED','PAYMENT_PENDING','OFFERED','WAITING_TERMS'))>=c.capacity
      then raise exception '정원이 찼어요.'; end if;
    perform app_private.experience_check_seat(c,who);
    insert into app_private.experience_members(cohort,uid,state,agreed,hold_until,experiment)
      values(cid,who,case when c.price=0 then 'WAITING_TERMS' else 'PAYMENT_PENDING' end,c.version,
        case when c.price>0 then least(c.closes_at,seen_at+interval '24 hours') end,c.experiment)
      on conflict(cohort,uid) do update set state=excluded.state,agreed=excluded.agreed,hold_until=excluded.hold_until,
      requires=case when action='independent' then null else experience_members.requires end;
    perform app_private.experience_record(cid,who,case action
      when 'apply' then 'applied' when 'independent' then 'independent' else 'consented' end);
    perform app_private.experience_settle(c,who);
  elsif action='preview' then
    if m.uid is null or m.state<>'CONFIRMED' or jsonb_typeof(body->'enabled') is distinct from 'boolean'
      then raise exception '확정된 참가 정보의 공개 범위를 확인해 주세요.'; end if;
    enabled:=(body->>'enabled')::boolean;
    update app_private.experience_members set preview=enabled where cohort=cid and uid=who;
    if not enabled then
      delete from app_private.experience_choices x where (x.owner=who or x.peer=who)
        and (x.scope=cid or exists(select 1 from app_private.experience_sessions y where y.cohort=cid and y.id=x.scope));
    end if;
  elsif action='self_attendance' then
    if m.uid is null or m.state<>'CONFIRMED' or c.status='CANCELLED' or
      seen_at not between s.starts_at-interval '15 minutes' and s.ends_at+interval '1 hour'
      then raise exception '참석 요청 가능 시간과 참가 상태를 확인해 주세요.'; end if;
    insert into app_private.experience_attendance(session,uid,source,recorded_by) values(s.id,who,'SELF',who)
      on conflict(session,uid) do nothing;
  elsif action in ('before_choice','after_choice') then
    stage:=case when action='before_choice' then 'BEFORE' else 'AFTER' end;
    scope_id:=case when stage='BEFORE' then cid else s.id end;
    if jsonb_typeof(body->'enabled') is distinct from 'boolean' then raise exception '선택 값을 확인해 주세요.'; end if;
    enabled:=(body->>'enabled')::boolean;
    if enabled and not (case when stage='BEFORE' then c.kind='TRIAL' and c.status='RECRUITING'
      and c.closes_at>seen_at and app_private.experience_preview(cid,who,target_peer)
      else c.experiment='C' and app_private.experience_shared(s.id,who,target_peer) and exists(
        select 1 from app_private.experience_members where cohort=cid and uid=target_peer and preview) end)
      then raise exception '현재 선택할 수 있는 참가자가 아니에요.'; end if;
    if enabled then
      if (select count(*) from app_private.experience_choices where scope=scope_id and phase=stage and owner=who)>=8
        then raise exception '함께하고 싶은 사람은 최대 8명까지 고를 수 있어요.'; end if;
      insert into app_private.experience_choices values(scope_id,stage,who,target_peer) on conflict do nothing;
    else
      delete from app_private.experience_choices where (scope,phase,owner,experience_choices.peer)=(scope_id,stage,who,target_peer);
    end if;
    return jsonb_build_object('mutual',app_private.experience_mutual(scope_id,stage,who,target_peer)
      and (stage<>'BEFORE' or app_private.experience_preview(cid,who,target_peer) and app_private.experience_preview(cid,target_peer,who)));
  elsif action in ('preference','skip_preference','feedback') then
    if s.ends_at>seen_at or c.status='CANCELLED' or not exists(select 1 from app_private.experience_attendance
      where session=s.id and uid=who and source='HOST') then raise exception '진행자가 참석을 확인한 후에 응답해 주세요.'; end if;
    if action='skip_preference' then
      delete from app_private.experience_followup_preferences where session=s.id and uid=who;
      delete from app_private.experience_choices where scope=s.id and phase='AFTER' and owner=who;
    elsif action='feedback' then
      insert into app_private.experience_feedback values(s.id,who,(body->>'activityScore')::smallint,
        (body->>'groupScore')::smallint,(body->>'wouldReturnAlone')::boolean)
        on conflict(session,uid) do update set activity=excluded.activity,group_score=excluded.group_score,
          would_return_alone=excluded.would_return_alone;
    else
      if not exists(select 1 from app_private.intent_activities where id=body->>'activity' and active) or
        (choice_mode in ('PREFERRED','REQUIRED') and not exists(select 1 from app_private.experience_choices
          where scope=s.id and phase='AFTER' and owner=who and experience_choices.peer=target_peer
          and app_private.experience_shared(s.id,who,experience_choices.peer)))
        then raise exception '희망 활동과 실제 함께한 사람을 확인해 주세요.'; end if;
      insert into app_private.experience_followup_preferences values(s.id,who,body->>'activity',
        (body->>'from')::timestamptz,(body->>'to')::timestamptz,(body->>'budget')::int,
        body->>'style',choice_mode,target_peer) on conflict(session,uid) do update set activity=excluded.activity,
        available_from=excluded.available_from,available_to=excluded.available_to,budget=excluded.budget,
        style=excluded.style,mode=excluded.mode,partner=excluded.partner;
    end if;
    perform app_private.experience_record(cid,who,action);
    return app_private.experience_after(s.id,who);
  else
    raise exception '참여 요청을 확인해 주세요.';
  end if;
  return app_private.experience_detail(c,who,false);
end $$;

create or replace function app_private.experience_revise(c app_private.experience_cohorts,actor_id uuid) returns void
language plpgsql set search_path='' as $$
declare m app_private.experience_members;
begin
  for m in select * from app_private.experience_members where cohort=c.id and state not in ('CANCELLED','REJECTED')
  loop
    if app_private.experience_payment(c.id,m.uid)='COLLECTED' then
      perform app_private.experience_financial_event(c.id,m.uid,actor_id,'REFUND_PENDING');
    end if;
  end loop;
  update app_private.experience_members set state=case when state='APPROVAL_PENDING' then 'CANCELLED'
      when app_private.v82_admission(c) in ('AFTER_TRIAL','INVITE') then 'OFFERED' else 'WAITING_TERMS' end,
    agreed=null,hold_until=null,preview=false where cohort=c.id and state not in ('CANCELLED','REJECTED');
  update app_private.experience_cohorts set version=version+1 where id=c.id;
end $$;

create or replace function app_private.experience_operations(action text,body jsonb,who uuid) returns jsonb
language plpgsql set search_path='' as $$
declare cid uuid:=(body->>'id')::uuid; target uuid:=(body->>'user')::uuid; sid uuid:=(body->>'session')::uuid;
  c app_private.experience_cohorts; source_cohort app_private.experience_cohorts; p app_private.experience_programs;
  s app_private.experience_sessions; m app_private.experience_members; pref app_private.experience_followup_preferences;
  preferred uuid; roster uuid[]; first_at timestamptz; last_at timestamptz; total integer; ready_count integer;
  pid uuid:=(body->>'partner')::uuid; actor_role text; program_format text:=body->>'format';
  t timestamptz:=app_private.clock(); is_fixture boolean:=coalesce((body->>'fixture')::boolean,false);
begin
  if action='ops_create' then
    actor_role:=app_private.v82_partner_role(who,pid);
    if coalesce(actor_role,'') not in ('PLATFORM','ADMIN','OPERATOR') or not app_private.v82_partner_public(pid)
      then raise exception '프로그램을 등록할 공급자 운영 권한이 필요해요.'; end if;
    if not exists(select 1 from app_private.intent_activities where id=body->>'activity' and active)
      or is_fixture is distinct from app_private.mock() then raise exception '활동 카탈로그와 운영 모드를 확인해 주세요.'; end if;
    if body->>'source' is not null then
      select * into source_cohort from app_private.experience_cohorts where id=(body->>'source')::uuid;
      if not found or source_cohort.kind<>'TRIAL' or source_cohort.status='CANCELLED'
        or not exists(select 1 from app_private.experience_programs p0 where p0.id=source_cohort.program and p0.fixture=is_fixture and p0.partner is not distinct from pid)
        or not exists(select 1 from app_private.experience_sessions where cohort=source_cohort.id and ends_at<=t) then
        raise exception '종료된 체험 일정을 선택해 주세요.';
      end if;
    end if;
    insert into app_private.experience_programs(activity,title,description,region,instructor,host,venue,difficulty,requirements,policy,safety,created_by,fixture,partner)
      values(body->>'activity',btrim(body->>'title'),btrim(body->>'description'),btrim(body->>'region'),
        btrim(body->>'instructor'),btrim(body->>'host'),btrim(body->>'venue'),btrim(body->>'difficulty'),
        btrim(body->>'requirements'),btrim(body->>'policy'),btrim(body->>'safety'),who,is_fixture,pid) returning * into p;
    insert into app_private.experience_cohorts(program,source,kind,price,minimum,capacity,opens_at,closes_at,payment_notice,experiment,format,admission)
      values(p.id,source_cohort.id,case when source_cohort.id is not null or program_format in ('EXISTING','NEW_COHORT') then 'SEASON' else 'TRIAL' end,
        (body->>'price')::int,(body->>'minimum')::int,(body->>'capacity')::int,(body->>'opensAt')::timestamptz,
        (body->>'closesAt')::timestamptz,coalesce(body->>'paymentNotice',''),
        case when source_cohort.id is not null then source_cohort.experiment else case when actor_role='PLATFORM' then coalesce(body->>'experiment','C') else 'C' end end,
        program_format,body->>'admission')
      returning * into c;
    perform app_private.experience_record(c.id,who,'created');
    return app_private.v82_operations_view(c,who);
  end if;

  select * into c from app_private.experience_cohorts where id=cid;
  select * into p from app_private.experience_programs where id=c.program;
  actor_role:=app_private.v82_partner_role(who,p.partner);
  if c.id is null or actor_role is null or p.fixture and not app_private.mock()
    or actor_role='INSTRUCTOR' and action not in ('ops_attend','ops_unattend')
    then raise exception '이 프로그램을 관리할 운영자 또는 관리자 권한이 없어요.'; end if;
  if c.version is distinct from (body->>'version')::int then raise exception '변경된 운영 내용을 새로 확인해 주세요.'; end if;
  if not app_private.v82_partner_public(p.partner)
    and action not in ('ops_refund','ops_cancel_member','ops_cancel_cohort','ops_expire')
    then raise exception '운영이 중지된 공급자의 프로그램이에요.'; end if;
  select min(starts_at),max(ends_at),count(*) into first_at,last_at,total from app_private.experience_sessions where cohort=c.id;
  if action in ('ops_update','ops_session') then
    if c.status not in ('DRAFT','RECRUITING') or first_at<=t then raise exception '시작한 프로그램의 조건을 바꿀 수 없어요.'; end if;
    if action='ops_update' then
      if (body->>'capacity')::int<(select count(*) from app_private.experience_members where cohort=c.id and state<>'CANCELLED')
        then raise exception '현재 신청 인원보다 정원을 작게 설정할 수 없어요.'; end if;
      update app_private.experience_programs set title=btrim(body->>'title'),description=btrim(body->>'description'),
        instructor=btrim(body->>'instructor'),host=btrim(body->>'host'),region=btrim(body->>'region'),venue=btrim(body->>'venue'),
        difficulty=btrim(body->>'difficulty'),requirements=btrim(body->>'requirements'),policy=btrim(body->>'policy'),
        safety=btrim(body->>'safety'),version=version+1 where id=c.program;
      update app_private.experience_cohorts set price=(body->>'price')::int,minimum=(body->>'minimum')::int,
        capacity=(body->>'capacity')::int,payment_notice=coalesce(body->>'paymentNotice',''),
        opens_at=(body->>'opensAt')::timestamptz,closes_at=(body->>'closesAt')::timestamptz where id=c.id;
      if (body->>'closesAt')::timestamptz>first_at or (c.status='RECRUITING' and (body->>'closesAt')::timestamptz<=t)
        then raise exception '모집 마감은 활동 시작 전이어야 해요.'; end if;
    else
      if (body->>'startsAt')::timestamptz<greatest(c.closes_at,t) or
        (sid is null and total>=case when c.kind='TRIAL' then 1 else 12 end) or exists(
          select 1 from app_private.experience_sessions se where se.cohort=cid and se.id is distinct from sid
            and se.starts_at<(body->>'endsAt')::timestamptz and se.ends_at>(body->>'startsAt')::timestamptz)
        then raise exception '모집 마감 이후 겹치지 않는 일정을 입력해 주세요.'; end if;
      if sid is null then
        insert into app_private.experience_sessions(cohort,starts_at,ends_at,agenda)
          values(cid,(body->>'startsAt')::timestamptz,(body->>'endsAt')::timestamptz,btrim(body->>'agenda'));
      else
        update app_private.experience_sessions set starts_at=(body->>'startsAt')::timestamptz,
          ends_at=(body->>'endsAt')::timestamptz,agenda=btrim(body->>'agenda') where id=sid and cohort=cid;
        if not found then raise exception '수정할 일정을 확인해 주세요.'; end if;
      end if;
    end if;
    perform app_private.experience_revise(c,who);
  elsif action='ops_publish' then
    if c.status<>'DRAFT' or c.closes_at<=t or first_at is null or c.closes_at>first_at or (c.kind='SEASON' and total<2)
      then raise exception '모집 기간과 전체 일정을 확인해 주세요. 정기 반에는 일정이 2개 이상 필요해요.'; end if;
    update app_private.experience_cohorts set status='RECRUITING' where id=cid;
  elsif action='ops_close' then
    select count(*) into ready_count from app_private.experience_members where cohort=cid and state='CONFIRMED' and agreed=c.version;
    if c.status<>'RECRUITING' or ready_count<c.minimum then raise exception '최소 확정 인원을 확인해 주세요.'; end if;
    for target in select uid from app_private.experience_members where cohort=cid and state not in ('CONFIRMED','CANCELLED')
    loop
      perform app_private.experience_cancel_member(cid,target,who);
    end loop;
    update app_private.experience_cohorts set status='CLOSED' where id=cid;
  elsif action='ops_complete' then
    if c.status<>'CLOSED' or last_at>t then raise exception '마감된 프로그램의 마지막 일정이 끝나야 완료할 수 있어요.'; end if;
    update app_private.experience_cohorts set status='COMPLETED' where id=cid;
  elsif action='ops_cancel_cohort' then
    if c.status='COMPLETED' or exists(select 1 from app_private.experience_sessions ss
      join app_private.experience_attendance a on a.session=ss.id and a.source='HOST' where ss.cohort=cid)
      then raise exception '이미 진행한 프로그램은 전체 취소할 수 없어요.'; end if;
    update app_private.experience_cohorts set status='CANCELLED' where id=cid;
    for target in select uid from app_private.experience_members where cohort=cid and state<>'CANCELLED' loop
      perform app_private.experience_cancel_member(cid,target,who);
    end loop;
  elsif action='ops_expire' then
    for target in select uid from app_private.experience_members
      where cohort=cid and state in ('PAYMENT_PENDING','APPROVAL_PENDING','OFFERED') and hold_until<=t
    loop
      perform app_private.experience_cancel_member(cid,target,who);
      perform app_private.experience_record(cid,who,'hold_expired');
    end loop;
  elsif action='ops_announce' then
    update app_private.experience_cohorts set announcement=coalesce(btrim(body->>'announcement'),''),
      cost=coalesce((body->>'cost')::int,c.cost) where id=cid;
  elsif action='ops_offer' then
    if c.source is null or c.status<>'RECRUITING' or c.closes_at<=t
      then raise exception '모집 중인 후속 반을 선택해 주세요.'; end if;
    select coalesce(array_agg(distinct x::uuid),'{}') into roster from jsonb_array_elements_text(body->'users') x;
    if cardinality(roster)=0 or (select count(*) from app_private.experience_members
      where cohort=cid and app_private.experience_state(experience_members)<>'EXPIRED'
        and state<>'CANCELLED' and not(uid=any(roster)))+cardinality(roster)>c.capacity
      then raise exception '제안할 인원과 반 정원을 확인해 주세요.'; end if;
    foreach target in array roster loop
      perform app_private.experience_check_seat(c,target);
      if exists(select 1 from unnest(roster) other where app_private.discovery_blocked(other,target)) then
        raise exception '이 구성으로 함께 배정하기 어려워요.';
      end if;
      select r.* into pref from app_private.experience_followup_preferences r join app_private.experience_sessions se on se.id=r.session
      join app_private.experience_attendance a on a.session=se.id and a.uid=r.uid and a.source='HOST'
      where se.cohort=c.source and r.uid=target and r.activity=p.activity and r.budget>=c.price
        and r.available_from<=first_at and r.available_to>=last_at;
      if not found then raise exception '희망 활동, 예산 또는 일정이 맞는 참석자만 제안할 수 있어요.'; end if;
      preferred:=null;
      if c.experiment='C' and pref.mode='REQUIRED' then
        preferred:=pref.partner;
        if not app_private.experience_mutual(pref.session,'AFTER',target,preferred) or not (preferred=any(roster) or exists(
          select 1 from app_private.experience_members where cohort=cid and uid=preferred and state<>'CANCELLED')) then
          raise exception '필수 공동 참여 조건을 충족하지 못했어요.';
        end if;
        if exists(select 1 from app_private.experience_followup_preferences rp where rp.session=pref.session and rp.uid=preferred
          and rp.mode='REQUIRED' and rp.partner<>target) then raise exception '필수 공동 참여 조건이 서로 맞지 않아요.'; end if;
      end if;
      insert into app_private.experience_members(cohort,uid,state,requires,experiment)
        values(cid,target,'OFFERED',preferred,c.experiment) on conflict(cohort,uid) do update
        set state='OFFERED',requires=excluded.requires where experience_members.state='CANCELLED'
          and app_private.experience_payment(cid,target)<>'REFUND_PENDING';
      if found then
        insert into public.notifications(user_id,title,body,path,created_at) values(target,'후속 반 제안','일정과 참가 조건을 확인해 주세요.',
          '/experiences/'||cid,t);
      end if;
    end loop;
  elsif action in ('ops_approve','ops_reject','ops_invite') then
    select * into m from app_private.experience_members where cohort=cid and uid=target;
    if c.status<>'RECRUITING' or t not between c.opens_at and c.closes_at or t=c.closes_at then
      raise exception '모집 기간을 확인해 주세요.';
    end if;
    if action='ops_invite' then
      if app_private.v82_admission(c)<>'INVITE' or coalesce(app_private.experience_state(m),'CANCELLED') not in ('CANCELLED','REJECTED')
        or not app_private.v7_pair(who,target) or app_private.experience_payment(cid,target)='REFUND_PENDING' then
        raise exception '초대할 수 있는 참가자를 확인해 주세요.';
      end if;
    elsif app_private.experience_state(m) is distinct from 'APPROVAL_PENDING' or m.agreed is distinct from c.version then
      raise exception '현재 검토할 수 있는 신청이 없어요.';
    end if;
    if action='ops_reject' then
      update app_private.experience_members set state='REJECTED',hold_until=null,agreed=null where cohort=cid and uid=target;
    else
      if (select count(*) from app_private.experience_members x where x.cohort=cid and x.uid<>target
        and app_private.experience_state(x) in ('CONFIRMED','PAYMENT_PENDING','WAITING_TERMS','OFFERED'))>=c.capacity then
        raise exception '정원이 찼어요.';
      end if;
      perform app_private.experience_check_seat(c,target);
      if action='ops_invite' then
        insert into app_private.experience_members(cohort,uid,state,hold_until,experiment)
          values(cid,target,'OFFERED',least(c.closes_at,t+interval '48 hours'),c.experiment)
          on conflict(cohort,uid) do update set state='OFFERED',hold_until=excluded.hold_until,agreed=null;
      else
        update app_private.experience_members set state=case when c.price=0 then 'WAITING_TERMS' else 'PAYMENT_PENDING' end,
          hold_until=case when c.price>0 then least(c.closes_at,t+interval '24 hours') end where cohort=cid and uid=target;
        perform app_private.experience_settle(c,target);
      end if;
    end if;
    insert into public.notifications(user_id,title,body,path,created_at) values(target,
      case action when 'ops_invite' then '프로그램 초대' when 'ops_approve' then '프로그램 신청 승인' else '프로그램 신청 결과' end,
      '참가 상태와 다음 단계를 확인해 주세요.','/experiences/'||cid,t);
  elsif action in ('ops_payment','ops_refund','ops_cancel_member','ops_attend','ops_unattend') then
    select * into m from app_private.experience_members where cohort=cid and uid=target;
    if not found then raise exception '신청한 참가자만 관리할 수 있어요.'; end if;
    if action='ops_payment' then
      if m.state='CONFIRMED' and app_private.experience_payment(cid,target)='COLLECTED' then
        return app_private.v82_operations_view(c,who);
      end if;
      if c.status<>'RECRUITING' or c.price<=0 or m.state<>'PAYMENT_PENDING'
        or m.agreed is distinct from c.version or m.hold_until<=t or c.closes_at<=t
        or (body->>'amount')::int is distinct from c.price
        then raise exception '현재 참가비와 결제 확인 기한을 확인해 주세요.'; end if;
      perform app_private.experience_check_seat(c,target);
      perform app_private.experience_financial_event(cid,target,who,'COLLECTED');
      perform app_private.experience_settle(c,target);
    elsif action='ops_refund' then
      if app_private.experience_payment(cid,target) not in ('REFUND_PENDING','REFUNDED')
        then raise exception '환불 대기 상태를 확인해 주세요.'; end if;
      perform app_private.experience_financial_event(cid,target,who,'REFUNDED');
    elsif action='ops_cancel_member' then
      if exists(select 1 from app_private.experience_attendance a join app_private.experience_sessions ss on ss.id=a.session
        where ss.cohort=cid and a.uid=target and a.source='HOST') then raise exception '실제 참석 기록을 먼저 확인해 주세요.'; end if;
      perform app_private.experience_cancel_member(cid,target,who);
    else
      select * into s from app_private.experience_sessions where id=sid and cohort=cid;
      if not found or c.status not in ('CLOSED','COMPLETED') or m.state<>'CONFIRMED' or m.agreed is distinct from c.version
        or t<s.starts_at-interval '15 minutes' then raise exception '모집을 마감한 프로그램의 확정 참가자와 참석 시간을 확인해 주세요.'; end if;
      if action='ops_attend' then
        insert into app_private.experience_attendance values(s.id,target,'HOST',who,now())
          on conflict(session,uid) do update set source='HOST',recorded_by=excluded.recorded_by,recorded_at=excluded.recorded_at
          where experience_attendance.source<>'HOST';
      else
        delete from app_private.experience_attendance where session=s.id and uid=target;
        delete from app_private.experience_feedback where session=s.id and uid=target;
        delete from app_private.experience_followup_preferences where session=s.id and (uid=target or partner=target);
        delete from app_private.experience_choices where scope=s.id and phase='AFTER' and (owner=target or peer=target);
        for m in select r.* from app_private.experience_members r join app_private.experience_cohorts sc on sc.id=r.cohort
          where sc.source=cid and r.state<>'CANCELLED' and (r.uid=target or r.requires=target)
          and not exists(select 1 from app_private.experience_sessions ss where ss.cohort=sc.id and ss.starts_at<=t)
        loop
          perform app_private.experience_cancel_member(m.cohort,m.uid,who);
        end loop;
      end if;
    end if;
  else
    raise exception '운영 작업을 확인해 주세요.';
  end if;
  perform app_private.experience_record(cid,who,action);
  select * into c from app_private.experience_cohorts where id=cid;
  return app_private.v82_operations_view(c,who);
end $$;

create or replace function public.experience_query(action text,body jsonb default '{}') returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare who uuid:=auth.uid(); cid uuid:=(body->>'id')::uuid; c app_private.experience_cohorts;
  s app_private.experience_sessions;
begin
  if length(body::text)>500 then raise exception '요청을 확인해 주세요.'; end if;
  if action='catalog' then
    return coalesce((select jsonb_agg(app_private.experience_card(x) order by x.closes_at)
      from (select * from app_private.experience_cohorts c0 where app_private.experience_public(c0)
        and c0.status='RECRUITING' and c0.closes_at>app_private.clock()
        order by c0.closes_at limit 30) x),'[]');
  end if;
  if action='detail' then
    select * into c from app_private.experience_cohorts where id=cid;
    if not found or not coalesce(app_private.experience_public(c) or (app_private.active(who) and exists(
      select 1 from app_private.experience_members where cohort=c.id and uid=who
        and exists(select 1 from app_private.experience_programs p where p.id=c.program and (not p.fixture or app_private.mock())))),false) then return null; end if;
    return app_private.experience_detail(c,case when app_private.active(who) then who end,false);
  end if;
  if who is null or app_private.active(who) is distinct from true then raise exception '가입 및 인증을 완료해 주세요.'; end if;
  if action='mine' then
    return coalesce((select jsonb_agg(app_private.experience_card(c0)||jsonb_build_object('membershipState',
      app_private.experience_state(m)) order by c0.closes_at desc) from (select * from app_private.experience_members
      where uid=who order by cohort limit 100) m join app_private.experience_cohorts c0 on c0.id=m.cohort
      join app_private.experience_programs p on p.id=c0.program and (not p.fixture or app_private.mock())),'[]');
  elsif action='after' then
    select x.* into s from app_private.experience_sessions x join app_private.experience_cohorts c0 on c0.id=x.cohort
      join app_private.experience_programs p on p.id=c0.program and (not p.fixture or app_private.mock()) where x.id=cid;
    if not found or s.ends_at>app_private.clock() or not exists(select 1 from app_private.experience_attendance
      where session=s.id and uid=who and source='HOST') then raise exception '진행자가 참석을 확인한 후에 열려요.'; end if;
    return app_private.experience_after(s.id,who);
  elsif action='ops_list' then
    if not app_private.is_admin(who) and not exists(select 1 from app_private.v82_partner_members m
      where m.uid=who and app_private.v82_partner_role(who,m.partner) is not null) then
      raise exception '프로그램 운영 권한이 필요해요.';
    end if;
    return coalesce((select jsonb_agg(app_private.experience_card(x) order by x.opens_at desc)
      from (select c0.* from app_private.experience_cohorts c0 join app_private.experience_programs p on p.id=c0.program
        where (not p.fixture or app_private.mock()) and app_private.v82_partner_role(who,p.partner) is not null order by c0.opens_at desc limit 60) x),'[]');
  elsif action='ops_detail' then
    select c0.* into c from app_private.experience_cohorts c0 join app_private.experience_programs p on p.id=c0.program
      where c0.id=cid and (not p.fixture or app_private.mock()) and app_private.v82_partner_role(who,p.partner) is not null;
    if not found then return null; end if;
    return app_private.v82_operations_view(c,who);
  end if;
  raise exception '프로그램을 조회할 권한이 없어요.';
end $$;
