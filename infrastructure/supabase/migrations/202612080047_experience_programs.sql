-- The activity catalog describes what to do. Programs and cohorts describe actual supply.
create table app_private.experience_programs (
  id uuid primary key default gen_random_uuid(),
  activity text not null references app_private.intent_activities,
  title text not null check(length(btrim(title)) between 2 and 80),
  description text not null check(length(btrim(description)) between 5 and 2000),
  region text not null check(length(btrim(region)) between 2 and 60),
  instructor text not null check(length(btrim(instructor)) between 2 and 80),
  host text not null check(length(btrim(host)) between 2 and 80),
  venue text not null check(length(btrim(venue)) between 2 and 140),
  difficulty text not null check(length(btrim(difficulty)) between 2 and 80),
  requirements text not null check(length(btrim(requirements)) between 2 and 350),
  policy text not null check(length(btrim(policy)) between 2 and 500),
  safety text not null check(length(btrim(safety)) between 2 and 500),
  created_by uuid references public.profiles on delete set null,
  fixture boolean not null default false,
  version integer not null default 1
);

create table app_private.experience_cohorts (
  id uuid primary key default gen_random_uuid(),
  program uuid not null references app_private.experience_programs,
  source uuid references app_private.experience_cohorts,
  kind text not null check(kind in ('TRIAL','SEASON')),
  status text not null default 'DRAFT' check(status in ('DRAFT','RECRUITING','CLOSED','COMPLETED','CANCELLED')),
  price integer not null check(price between 0 and 2000000),
  minimum integer not null check(minimum between 1 and 30),
  capacity integer not null check(capacity between minimum and 30),
  opens_at timestamptz not null,
  closes_at timestamptz not null,
  payment_notice text not null default '' check(length(payment_notice)<=500),
  announcement text not null default '' check(length(announcement)<=500),
  cost integer not null default 0 check(cost between 0 and 100000000),
  experiment text not null default 'C' check(experiment in ('A','B','C')),
  version integer not null default 1,
  check(opens_at<closes_at),
  check((kind='TRIAL')=(source is null)),
  check(price=0 or length(btrim(payment_notice))>=2)
);
create index experience_by_program on app_private.experience_cohorts(program);
create index experience_catalog on app_private.experience_cohorts(status,opens_at,closes_at);

create table app_private.experience_sessions (
  id uuid primary key default gen_random_uuid(),
  cohort uuid not null references app_private.experience_cohorts,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  agenda text not null check(length(btrim(agenda)) between 2 and 350),
  check(ends_at>starts_at and ends_at<=starts_at+interval '8 hours'),
  unique(cohort,starts_at)
);

create table app_private.experience_members (
  cohort uuid references app_private.experience_cohorts,
  uid uuid references public.profiles,
  state text not null check(state in ('OFFERED','WAITING_TERMS','PAYMENT_PENDING','CONFIRMED','CANCELLED')),
  agreed integer,
  hold_until timestamptz,
  preview boolean not null default false,
  requires uuid references public.profiles,
  experiment text not null check(experiment in ('A','B','C')),
  primary key(cohort,uid),
  check(requires is distinct from uid)
);
create index experience_by_member on app_private.experience_members(uid,cohort);

-- Immutable payment/refund events retain the amount and identity of the reviewing operator.
create table app_private.experience_finance (
  id bigint generated always as identity primary key,
  cohort uuid not null,
  uid uuid not null,
  amount integer not null check(amount>0),
  state text not null check(state in ('COLLECTED','REFUND_PENDING','REFUNDED')),
  paid_via text not null check(paid_via in ('MANUAL','MOCK')),
  actor uuid references public.profiles on delete set null,
  created_at timestamptz not null default now(),
  foreign key(cohort,uid) references app_private.experience_members
);
create index experience_finance_history on app_private.experience_finance(cohort,uid,id desc);

create table app_private.experience_attendance (
  session uuid references app_private.experience_sessions,
  uid uuid references public.profiles,
  source text not null check(source in ('HOST','SELF')),
  recorded_by uuid references public.profiles on delete set null,
  recorded_at timestamptz not null default now(),
  primary key(session,uid)
);
create index experience_attendance_by_user on app_private.experience_attendance(uid,session);

-- Choices before attending are scoped to the trial. Afterwards they are scoped to a verified session.
create table app_private.experience_choices (
  scope uuid not null,
  phase text not null check(phase in ('BEFORE','AFTER')),
  owner uuid references public.profiles on delete cascade,
  peer uuid references public.profiles on delete cascade,
  primary key(scope,phase,owner,peer),
  check(owner<>peer)
);
create table app_private.experience_followup_preferences (
  session uuid references app_private.experience_sessions,
  uid uuid references public.profiles,
  activity text not null references app_private.intent_activities,
  available_from timestamptz not null,
  available_to timestamptz not null,
  budget integer not null check(budget between 0 and 2000000),
  style text not null check(style in ('ACTIVITY','CASUAL','CONTINUE')),
  mode text not null check(mode in ('INDEPENDENT','PREFERRED','REQUIRED')),
  partner uuid references public.profiles on delete cascade,
  primary key(session,uid),
  check(available_to>available_from),
  check((mode='INDEPENDENT')=(partner is null) and partner is distinct from uid)
);
create table app_private.experience_feedback (
  session uuid references app_private.experience_sessions,
  uid uuid references public.profiles,
  activity smallint not null check(activity between 1 and 5),
  group_score smallint not null check(group_score between 1 and 5),
  would_return_alone boolean not null,
  primary key(session,uid)
);
create table app_private.experience_wishes (
  uid uuid references public.profiles,
  activity text references app_private.intent_activities,
  region text not null check(length(btrim(region)) between 2 and 60),
  primary key(uid,activity,region)
);

create table app_private.experience_events (
  id bigint generated always as identity primary key,
  cohort uuid references app_private.experience_cohorts,
  actor uuid references public.profiles on delete set null,
  event text not null,
  fixture boolean not null,
  created_at timestamptz not null default now()
);
create index experience_event_history on app_private.experience_events(cohort,id desc);

do $$
declare name text;
begin
  foreach name in array array['programs','cohorts','sessions','members','finance','attendance','choices','followup_preferences',
    'feedback','wishes','events'] loop
    execute format('alter table app_private.%I enable row level security','experience_'||name);
    execute format('revoke all on app_private.%I from public, anon, authenticated','experience_'||name);
  end loop;
end $$;
