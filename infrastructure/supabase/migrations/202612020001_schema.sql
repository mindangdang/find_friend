create schema if not exists extensions;
create extension if not exists postgis with schema extensions;
create extension if not exists pg_cron with schema pg_catalog;
create schema app_private;
revoke all on schema app_private from public, anon, authenticated;

create table app_private.runtime (singleton boolean primary key default true check(singleton), mock boolean not null default false, test_now timestamptz);
insert into app_private.runtime default values;

create table public.app_config (
  singleton boolean primary key default true check(singleton),
  min_age int not null default 19 check(min_age >= 19),
  age_gap int not null default 3 check(age_gap = 3),
  transit_max int not null default 90 check(transit_max = 90),
  prefilter_m int not null default 70000 check(prefilter_m > 0),
  group_min int not null default 3 check(group_min = 3),
  group_max int not null default 6 check(group_max = 6),
  first_meeting_days int not null default 14 check(first_meeting_days = 14),
  deposit_amount int not null default 5000 check(deposit_amount > 0),
  cancellation_hours int not null default 24 check(cancellation_hours > 0),
  deposit_min int not null default 3 check(deposit_min >= 3),
  checkin_before int not null default 30 check(checkin_before >= 0),
  checkin_after int not null default 60 check(checkin_after > 0),
  radius_m int not null default 100 check(radius_m > 0),
  accuracy_m int not null default 50 check(accuracy_m > 0),
  overlap_minutes int not null default 30 check(overlap_minutes > 0),
  checkin_min int not null default 3 check(checkin_min >= 3),
  w_transit numeric not null default .45 check(w_transit >= 0),
  w_interest numeric not null default .30 check(w_interest >= 0),
  w_age numeric not null default .15 check(w_age >= 0),
  w_activity numeric not null default .10 check(w_activity >= 0),
  check(w_transit + w_interest + w_age + w_activity = 1)
);
insert into public.app_config default values;

create table public.private_user_data (
  user_id uuid primary key references auth.users on delete cascade,
  birth_date date, terms_at timestamptz, identity_at timestamptz, face_at timestamptz,
  status text not null default 'PENDING' check(status in ('PENDING','ACTIVE','RESTRICTED','DELETION_REQUESTED')),
  notifications_enabled boolean not null default true,
  created_at timestamptz not null default now()
);
create table public.profiles (
  user_id uuid primary key references public.private_user_data on delete cascade,
  nickname text not null check(length(nickname) between 1 and 24),
  gender text not null check(gender in ('미공개','여성','남성','기타')),
  photo_path text not null,
  bio text not null check(length(bio) <= 300),
  region text not null check(length(region) between 1 and 40),
  last_active timestamptz not null default now()
);
create table public.identity_verifications (
  id bigint generated always as identity primary key, user_id uuid not null references public.private_user_data on delete cascade,
  provider text not null, reference text unique not null, verified_at timestamptz not null
);
create table public.face_verifications (
  id bigint generated always as identity primary key, user_id uuid not null references public.private_user_data on delete cascade,
  provider text not null, reference text unique not null, verified_at timestamptz not null, photo_path text not null
);
create table public.user_locations (
  user_id uuid primary key references public.private_user_data on delete cascade,
  point extensions.geography(Point,4326) not null, region text not null, revision uuid not null default gen_random_uuid()
);
create index location_space on public.user_locations using gist(point);
create table public.interests (id text primary key, label text unique not null);
insert into public.interests values ('coffee','카페'),('walk','산책'),('photo','사진'),('book','독서'),('run','러닝'),('show','전시'),('food','맛집'),('movie','영화'),('music','음악'),('game','보드게임');
create table public.user_interests (
  user_id uuid references public.profiles on delete cascade, interest_id text references public.interests on delete cascade,
  primary key(user_id,interest_id)
);
create table public.transit_time_cache (
  from_id uuid references public.user_locations on delete cascade, to_id uuid references public.user_locations on delete cascade,
  from_revision uuid not null, to_revision uuid not null, minutes int not null check(minutes > 0), expires_at timestamptz not null,
  primary key(from_id,to_id), check(from_id <> to_id)
);
create table public.user_blocks (
  blocker uuid references public.private_user_data on delete cascade, blocked uuid references public.private_user_data on delete cascade,
  created_at timestamptz not null default now(), primary key(blocker,blocked), check(blocker <> blocked)
);
create index user_blocks_reverse on public.user_blocks(blocked,blocker);

create table public.groups (
  id uuid primary key default gen_random_uuid(), creator uuid references public.profiles on delete set null,
  name text not null check(length(name) between 1 and 50), description text not null check(length(description) <= 250),
  status text not null default 'FORMING' check(status in ('FORMING','ACTIVE','MEETING_SCHEDULED','VERIFIED','EXPIRED','DISBANDED')),
  created_at timestamptz not null default now(), activated_at timestamptz, deadline timestamptz, first_verified_at timestamptz
);
create index groups_deadline on public.groups(deadline) where first_verified_at is null;
create table public.group_members (
  group_id uuid references public.groups on delete cascade, user_id uuid references public.profiles on delete cascade,
  joined_at timestamptz not null, left_at timestamptz, last_read_at timestamptz, primary key(group_id,user_id)
);
create index group_members_user on public.group_members(user_id,group_id);
create table public.group_invitations (
  group_id uuid references public.groups on delete cascade, invitee uuid references public.profiles on delete cascade,
  sender uuid references public.profiles on delete set null, created_at timestamptz not null,
  status text not null default 'PENDING' check(status in ('PENDING','ACCEPTED','DECLINED')), primary key(group_id,invitee)
);
create index group_invites_user on public.group_invitations(invitee,status);
create table public.messages (
  id uuid primary key default gen_random_uuid(), group_id uuid not null references public.groups on delete cascade,
  author uuid references public.profiles on delete set null, body text not null check(length(body) between 1 and 1500),
  kind text not null default 'TEXT' check(kind in ('TEXT','SYSTEM')), reply_id uuid,
  created_at timestamptz not null, unique(group_id,id),
  foreign key(group_id,reply_id) references public.messages(group_id,id)
);
create index messages_group_time on public.messages(group_id,created_at desc,id desc);

create table public.meetings (
  id uuid primary key default gen_random_uuid(), group_id uuid not null references public.groups on delete cascade,
  proposer uuid references public.profiles on delete set null, title text not null check(length(title) between 1 and 60),
  place text not null check(length(place) between 1 and 80), address text not null check(length(address) between 1 and 160),
  point extensions.geography(Point,4326) not null, created_at timestamptz not null, starts_at timestamptz,
  status text not null default 'VOTING' check(status in ('VOTING','FUNDING','CONFIRMED','VERIFIED','CLOSED','CANCELLED')),
  version int not null default 1, verified_at timestamptz, closed_at timestamptz, deposit_amount int not null check(deposit_amount > 0),
  unique(id,version)
);
create index meetings_group on public.meetings(group_id,created_at desc);
create index meetings_due on public.meetings(starts_at) where closed_at is null;
create table public.meeting_candidates (
  id uuid primary key default gen_random_uuid(), meeting_id uuid not null references public.meetings on delete cascade,
  version int not null, starts_at timestamptz not null, unique(meeting_id,version,starts_at), unique(meeting_id,id)
);
create table public.meeting_votes (
  meeting_id uuid, candidate_id uuid, user_id uuid references public.profiles on delete cascade,
  primary key(candidate_id,user_id), foreign key(meeting_id,candidate_id) references public.meeting_candidates(meeting_id,id) on delete cascade
);
create table public.meeting_participants (
  meeting_id uuid references public.meetings on delete cascade, user_id uuid references public.profiles on delete cascade,
  version int not null, state text not null check(state in ('ATTENDING','CHECKED_IN','CANCELLED','REVIEW','NO_SHOW')),
  primary key(meeting_id,user_id,version)
);
create table public.deposits (
  id uuid primary key default gen_random_uuid(), meeting_id uuid not null, user_id uuid not null, version int not null,
  amount int not null check(amount > 0),
  status text not null check(status in ('UNPAID','PAYMENT_PENDING','HELD','REFUND_PENDING','REFUNDED','UNDER_REVIEW','FORFEITED','FAILED')),
  foreign key(meeting_id,user_id,version) references public.meeting_participants on delete cascade, unique(meeting_id,user_id,version)
);
create index deposits_user on public.deposits(user_id,meeting_id);
create table public.payment_transactions (
  id uuid primary key default gen_random_uuid(), deposit_id uuid not null references public.deposits on delete cascade,
  idempotency_key text unique not null, kind text not null check(kind in ('PAY','REFUND')),
  status text not null check(status in ('SUCCEEDED','FAILED')), provider text not null, created_at timestamptz not null
);
create table public.meeting_checkins (
  meeting_id uuid, user_id uuid, version int, checked_at timestamptz not null,
  status text not null default 'CHECKED_IN' check(status in ('CHECKED_IN','REVIEW')),
  primary key(meeting_id,user_id,version), foreign key(meeting_id,user_id,version) references public.meeting_participants on delete cascade
);
create index checkins_window on public.meeting_checkins(meeting_id,version,checked_at);
create table public.disputes (
  id uuid primary key default gen_random_uuid(), deposit_id uuid not null unique references public.deposits on delete cascade,
  user_id uuid not null references public.profiles on delete cascade, reason text not null check(length(reason) between 1 and 500),
  status text not null default 'OPEN' check(status in ('OPEN','RESOLVED','REJECTED')), created_at timestamptz not null
);
create table public.reports (
  id uuid primary key default gen_random_uuid(), reporter uuid references public.profiles on delete set null,
  target_user uuid references public.profiles on delete set null, target_group uuid references public.groups on delete set null,
  target_message uuid references public.messages on delete set null, reason text not null check(length(reason) between 1 and 500),
  status text not null default 'OPEN' check(status in ('OPEN','RESOLVED','DISMISSED')), created_at timestamptz not null
);
create table public.notifications (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references public.private_user_data on delete cascade,
  title text not null, body text not null, path text, created_at timestamptz not null, read_at timestamptz,
  push_processed_at timestamptz, push_lease_until timestamptz, push_attempts int not null default 0
);
create index notifications_user on public.notifications(user_id,created_at desc);
create table public.device_tokens (
  token text primary key, user_id uuid not null references public.private_user_data on delete cascade, created_at timestamptz not null
);
create table public.audit_logs (
  id bigint generated always as identity primary key, actor uuid references auth.users on delete set null, event text not null,
  entity uuid, created_at timestamptz not null
);
create index audit_event on public.audit_logs(event,created_at);
create table app_private.rate_limits (
  user_id uuid references auth.users on delete cascade, action text, bucket timestamptz not null, count int not null,
  primary key(user_id,action)
);
create table app_private.admins (user_id uuid primary key references auth.users on delete cascade);

do $$
declare t record;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security',t.tablename);
    execute format('revoke all on public.%I from public, anon, authenticated',t.tablename);
  end loop;
end $$;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('profile-photos','profile-photos',false,5242880,array['image/jpeg','image/png','image/webp'])
on conflict(id) do nothing;
