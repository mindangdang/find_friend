-- Store no search terms, URLs, network identifiers or individual anonymous visit history.
create table app_private.experience_detail_daily (
  day date not null,
  cohort uuid references app_private.experience_cohorts on delete cascade,
  shared boolean not null,
  fixture boolean not null,
  views bigint not null default 1,
  primary key(day,cohort,shared,fixture)
);
create table app_private.first_discovery_searches (
  uid uuid primary key references public.profiles on delete cascade,
  searched_at timestamptz not null,
  fixture boolean not null
);
create table app_private.experience_shared_entries (
  cohort uuid references app_private.experience_cohorts on delete cascade,
  uid uuid references public.profiles on delete cascade,
  entered_at timestamptz not null,
  fixture boolean not null,
  primary key(cohort,uid)
);
alter table app_private.experience_detail_daily enable row level security;
alter table app_private.first_discovery_searches enable row level security;
alter table app_private.experience_shared_entries enable row level security;

create function public.product_observation(action text, body jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare who uuid:=auth.uid(); at_time timestamptz:=app_private.clock();
  fixture_visit boolean:=app_private.mock(); cid uuid; shared_link boolean;
begin
  if action='search' and app_private.active(who) then
    insert into app_private.first_discovery_searches values(who,at_time,fixture_visit)
    on conflict do nothing;
    return 'true'::jsonb;
  elsif action='detail' and coalesce(body->>'cohort','')~'^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$' then
    cid:=(body->>'cohort')::uuid;
    shared_link:=coalesce(body->>'source'='share',false);
    if not exists(select 1 from app_private.experience_cohorts c where c.id=cid and app_private.experience_public(c)) then
      return 'false'::jsonb;
    end if;
    insert into app_private.experience_detail_daily as d values((at_time at time zone 'Asia/Seoul')::date,cid,shared_link,fixture_visit,1)
      on conflict(day,cohort,shared,fixture) do update set views=d.views+1;
    if shared_link and app_private.active(who) then
      insert into app_private.experience_shared_entries values(cid,who,at_time,fixture_visit) on conflict do nothing;
    end if;
    return 'true'::jsonb;
  end if;
  return 'false'::jsonb;
end $$;
revoke all on function public.product_observation(text,jsonb) from public,anon,authenticated;
grant execute on function public.product_observation(text,jsonb) to anon,authenticated;

create view app_private.monthly_shared_participation as
with first_confirmations as (
  select s.cohort,s.uid,min(e.created_at) as confirmed_at
  from app_private.experience_shared_entries s join app_private.experience_events e on e.cohort=s.cohort and e.actor=s.uid
  where not s.fixture and not e.fixture and e.event='confirmed'
  group by s.cohort,s.uid,s.entered_at having min(e.created_at)>=s.entered_at
)
select date_trunc('month',confirmed_at at time zone 'Asia/Seoul')::date as month_start,count(*) as enrollments,
  count(distinct uid) as participants from first_confirmations group by month_start;
revoke all on app_private.monthly_shared_participation from public,anon,authenticated;
