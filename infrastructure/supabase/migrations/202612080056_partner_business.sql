-- One attribution per customer and supplier. Verified transactions are recorded separately from fee receipts.
create table app_private.partner_fee_terms (
  id bigint generated always as identity primary key,
  partner uuid not null references app_private.v82_partners,
  basis_points int check(basis_points between 0 and 10000),
  actor uuid references public.profiles on delete set null,
  recorded_at timestamptz not null default now()
);
create index partner_fee_terms_latest on app_private.partner_fee_terms(partner,id desc);

create table app_private.partner_acquisitions (
  id uuid primary key default gen_random_uuid(),
  partner uuid not null references app_private.v82_partners,
  cohort uuid not null references app_private.experience_cohorts,
  uid uuid,
  first_application timestamptz not null,
  source text not null check(source in ('PROGRAM','REFERRAL','OTHER')),
  fixture boolean not null,
  unique(partner,uid),
  foreign key(cohort,uid) references app_private.experience_members on delete set null (uid)
);
create index partner_acquisition_list on app_private.partner_acquisitions(partner,first_application desc);

create table app_private.partner_business_events (
  id bigint generated always as identity primary key,
  acquisition uuid not null references app_private.partner_acquisitions,
  event text not null check(event in ('REPORTED','NEW','EXISTING','REGISTERED','REFUNDED',
    'RENEWED','FEE_CONFIRMED','FEE_RECEIVED','FEE_RETURNED','VOID')),
  amount int check(amount between 0 and 100000000),
  terms bigint references app_private.partner_fee_terms,
  evidence text not null check(length(evidence) between 2 and 240),
  actor uuid references public.profiles on delete set null,
  recorded_at timestamptz not null default now()
);
create unique index partner_business_evidence on app_private.partner_business_events(acquisition,event,evidence)
  where event in ('REFUNDED','RENEWED','FEE_RECEIVED','FEE_RETURNED');
create index partner_business_history on app_private.partner_business_events(acquisition,id);
create unique index partner_business_unique_stage on app_private.partner_business_events(acquisition,event)
  where event in ('REPORTED','REGISTERED','FEE_CONFIRMED','VOID');
create unique index partner_business_customer_class on app_private.partner_business_events(acquisition)
  where event in ('NEW','EXISTING');

alter table app_private.partner_fee_terms enable row level security;
alter table app_private.partner_acquisitions enable row level security;
alter table app_private.partner_business_events enable row level security;
revoke all on app_private.partner_fee_terms,app_private.partner_acquisitions,
  app_private.partner_business_events from public,anon,authenticated;

create function app_private.partner_business_totals(aid uuid) returns table(
  customer text, gross bigint, refunds bigint, renewals bigint, fee_confirmed bigint, receipts bigint,
  fee_terms bigint, invalid boolean)
language sql stable set search_path='' as $$
  select max(event) filter(where event in ('NEW','EXISTING')),
    coalesce(sum(amount) filter(where event='REGISTERED'),0),
    coalesce(sum(amount) filter(where event='REFUNDED'),0),
    count(*) filter(where event='RENEWED'),
    max(amount) filter(where event='FEE_CONFIRMED'),
    coalesce(sum(case event when 'FEE_RECEIVED' then amount when 'FEE_RETURNED' then -amount end),0),
    max(terms) filter(where event in ('REGISTERED','FEE_CONFIRMED')),
    count(*) filter(where event='VOID')>0
  from app_private.partner_business_events where acquisition=aid
$$;

create function app_private.partner_business_due(t app_private.partner_fee_terms,gross bigint,refunds bigint)
returns bigint language sql immutable set search_path='' as $$
  select case when t.basis_points is not null then round((gross-refunds)*t.basis_points/10000.0)::bigint end
$$;

create function public.partner_business(action text,body jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare who uuid:=auth.uid(); pid uuid:=(body->>'partner')::uuid; cid uuid:=(body->>'cohort')::uuid;
  target uuid:=(body->>'user')::uuid; aid uuid:=(body->>'id')::uuid; p app_private.v82_partners;
  a app_private.partner_acquisitions; t app_private.partner_fee_terms; totals record; actor_role text;
  event_name text:=body->>'event'; evidence_text text:=btrim(body->>'evidence');
  amount_value int:=(body->>'amount')::int; rate int:=(body->>'basisPoints')::int;
  first_record record; due bigint;
begin
  if not coalesce(app_private.active(who),false) or jsonb_typeof(body) is distinct from 'object'
    or length(body::text)>1800 then raise exception '운영 정보를 확인해 주세요.'; end if;
  if action is distinct from 'list' then
    perform app_private.lock_state();
    perform app_private.limit_action(who,'partner_business',50);
  end if;
  select * into p from app_private.v82_partners where id=pid and (not fixture or app_private.mock());
  if not found then raise exception '공급자 운영 권한을 확인해 주세요.'; end if;
  actor_role:=app_private.v82_partner_role(who,p.id);
  if actor_role is null or actor_role not in ('PLATFORM','ADMIN','OPERATOR')
    then raise exception '공급자 운영 권한을 확인해 주세요.'; end if;
  select * into t from app_private.partner_fee_terms where partner=p.id order by id desc limit 1;

  if action='list' then
    return (
      with figures as materialized (
        select x.*, z.*, coalesce(q.nickname,'탈퇴한 고객') as nickname, pp.title,
          app_private.partner_business_due(terms,z.gross,z.refunds) due,
          exists(select 1 from app_private.experience_attendance h join app_private.experience_sessions s on s.id=h.session
            join app_private.experience_cohorts hc on hc.id=s.cohort join app_private.experience_programs hp on hp.id=hc.program
            where hp.partner=x.partner and hp.fixture=x.fixture and h.uid=x.uid and h.source='HOST'
              and hc.status<>'CANCELLED' and s.ends_at<=app_private.clock()) attended
        from app_private.partner_acquisitions x left join public.profiles q on q.user_id=x.uid
        join app_private.experience_cohorts c on c.id=x.cohort
        join app_private.experience_programs pp on pp.id=c.program
        cross join lateral app_private.partner_business_totals(x.id) z
        left join app_private.partner_fee_terms terms on terms.id=z.fee_terms
        where x.partner=p.id and (not x.fixture or app_private.mock())
      )
      select jsonb_build_object('basisPoints',t.basis_points,'summary',
        (select jsonb_build_object('reported',count(*),'acquired',count(*) filter(where customer='NEW'),
          'attended',count(*) filter(where attended and customer='NEW'),
          'registered',count(*) filter(where customer='NEW' and gross>refunds),
          'gross',coalesce(sum(gross) filter(where customer='NEW'),0),
          'refunded',coalesce(sum(refunds) filter(where customer='NEW'),0),
          'confirmedFee',coalesce(sum(figures.due) filter(where fee_confirmed is not null),0),
          'receivedFee',coalesce(sum(receipts),0),'renewals',coalesce(sum(renewals),0))
          from figures where not fixture and not invalid),
        'records',coalesce((select jsonb_agg(jsonb_build_object('id',x.id,'cohort',x.cohort,'nickname',x.nickname,
          'title',x.title,'source',x.source,'firstApplication',x.first_application,'attended',x.attended,
          'fixture',x.fixture,'customer',x.customer,'gross',x.gross,'refunds',x.refunds,'renewals',x.renewals,
          'confirmed',x.fee_confirmed is not null,'due',x.due,'receipts',x.receipts,'void',x.invalid,
          'history',(select jsonb_agg(jsonb_build_object('event',e.event,'amount',e.amount,'at',e.recorded_at,
            'evidence',e.evidence) order by e.id desc) from app_private.partner_business_events e where e.acquisition=x.id))
          order by x.first_application desc)
          from (select * from figures order by first_application desc limit 100) x),'[]'::jsonb))
    );
  end if;

  if p.status<>'APPROVED' and actor_role<>'PLATFORM' then raise exception '운영 승인을 확인해 주세요.'; end if;
  if evidence_text is null or length(evidence_text) not between 2 and 240 then raise exception '확인 근거를 입력해 주세요.'; end if;
  if action='terms' and actor_role='PLATFORM' then
    insert into app_private.partner_fee_terms(partner,basis_points,actor) values(p.id,rate,who);
    insert into app_private.v82_partner_audit(partner,actor,event,detail) values(p.id,who,'business_terms',evidence_text);
  elsif action='report' then
    if body->>'source' is null or body->>'source' not in ('PROGRAM','REFERRAL','OTHER')
      then raise exception '유입 경로를 선택해 주세요.'; end if;
    select m.cohort, pp.fixture, min(e.created_at) as submitted into first_record
      from app_private.experience_members m join app_private.experience_cohorts c on c.id=m.cohort
      join app_private.experience_programs pp on pp.id=c.program
      join app_private.experience_events e on e.cohort=c.id and e.actor=m.uid and e.event in ('applied','consented','independent','approval_requested')
      where m.uid=target and pp.partner=p.id and pp.fixture=p.fixture
      group by m.cohort,pp.fixture order by min(e.created_at),m.cohort limit 1;
    if first_record.cohort is distinct from cid or cid is null then raise exception '공급자의 첫 참가 신청에서 유입을 기록해 주세요.'; end if;
    insert into app_private.partner_acquisitions(partner,cohort,uid,first_application,source,fixture)
      values(p.id,cid,target,first_record.submitted,body->>'source',first_record.fixture) returning * into a;
    insert into app_private.partner_business_events(acquisition,event,evidence,actor)
      values(a.id,'REPORTED',evidence_text,who);
  elsif action='record' and actor_role='PLATFORM' then
    select * into a from app_private.partner_acquisitions where id=aid and partner=p.id and (not fixture or app_private.mock());
    if not found then raise exception '공급자의 유입 기록을 확인해 주세요.'; end if;
    select * into totals from app_private.partner_business_totals(a.id);
    if totals.invalid then raise exception '이미 무효 처리된 기록이에요.'; end if;
    case event_name
      when 'NEW', 'EXISTING' then amount_value:=null;
      when 'REGISTERED' then
        if totals.customer is distinct from 'NEW' or coalesce(amount_value,0)<=0
          then raise exception '신규 고객 확인과 실제 등록액이 필요해요.'; end if;
      when 'REFUNDED' then
        if coalesce(amount_value,0)<=0 or amount_value>totals.gross-totals.refunds
          then raise exception '등록액과 기존 환불액을 확인해 주세요.'; end if;
      when 'RENEWED' then
        if totals.gross<=totals.refunds or coalesce(amount_value,0)<=0
          then raise exception '유효한 신규 유료 등록과 재등록액이 필요해요.'; end if;
      when 'FEE_CONFIRMED', 'FEE_RECEIVED', 'FEE_RETURNED' then
        select * into t from app_private.partner_fee_terms where id=totals.fee_terms;
        due:=app_private.partner_business_due(t,totals.gross,totals.refunds);
        if due is null or totals.gross=0 then raise exception '등록 시점의 계약 수수료율을 확인해 주세요.'; end if;
        if event_name='FEE_CONFIRMED' then amount_value:=due; end if;
        if event_name='FEE_RECEIVED' and (totals.fee_confirmed is null or coalesce(amount_value,0)<=0 or amount_value>due-totals.receipts)
          then raise exception '확정 수수료와 수납 내역을 확인해 주세요.'; end if;
        if event_name='FEE_RETURNED' and (coalesce(amount_value,0)<=0 or amount_value>greatest(totals.receipts-due,0))
          then raise exception '환불로 인한 수수료 반환 가능액을 확인해 주세요.'; end if;
      when 'VOID' then
        if totals.gross<>totals.refunds or totals.receipts<>0
          then raise exception '등록액 환불 및 수수료 반환을 먼저 기록해 주세요.'; end if;
        amount_value:=null;
      else raise exception '기록 종류를 확인해 주세요.';
    end case;
    insert into app_private.partner_business_events(acquisition,event,amount,terms,evidence,actor)
      values(a.id,event_name,amount_value,case when event_name in ('REGISTERED','FEE_CONFIRMED') then t.id end,evidence_text,who);
  else raise exception '사업 기록 운영 권한을 확인해 주세요.';
  end if;
  return to_jsonb(true);
end $$;
revoke all on function public.partner_business(text,jsonb) from public,anon,authenticated;
grant execute on function public.partner_business(text,jsonb) to authenticated;
