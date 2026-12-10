-- Only the staging gateway can reserve an inference request. Production and local use no shared budget.
create table app_private.pilot_ai_budget (
  scope text not null,
  window_start timestamptz not null,
  requests integer not null check (requests>0),
  primary key (scope,window_start)
);
alter table app_private.pilot_ai_budget enable row level security;
revoke all on app_private.pilot_ai_budget from public,anon,authenticated;

create function public.pilot_ai_reserve(user_minute integer, user_day integer, all_minute integer, all_day integer)
returns integer language plpgsql security definer set search_path='' as $$
declare
  who uuid:=auth.uid();
  supplied text:=nullif(current_setting('request.headers',true),'')::jsonb->>'x-dongne-ai-budget';
  secret text;
  now_at timestamptz:=statement_timestamp();
  minute_start timestamptz:=date_trunc('minute',now_at,'UTC');
  day_start timestamptz:=date_trunc('day',now_at,'UTC');
  wait_seconds integer;
begin
  if who is null or app_private.mock() or (select environment from app_private.runtime) is distinct from 'staging'
    or not exists(select 1 from auth.users where id=who and not is_anonymous and deleted_at is null)
    or supplied is null or length(supplied) not between 32 and 128
    or not coalesce(user_minute between 1 and 120 and user_day between 1 and 1000
      and all_minute between 1 and 1200 and all_day between 1 and 10000,false) then
    raise insufficient_privilege;
  end if;
  select decrypted_secret into secret from vault.decrypted_secrets where name='dongne_ai_budget_secret';
  if secret is null or length(secret)<32 or extensions.digest(secret,'sha256')<>extensions.digest(supplied,'sha256') then
    raise insufficient_privilege;
  end if;

  -- All four reservations succeed together. Counters are shared by every gateway instance.
  perform pg_advisory_xact_lock(121102);
  with limits(scope,started,limit_count,retry_at) as (values
    ('all:minute',minute_start,all_minute,minute_start+interval '1 minute'),
    ('all:day',day_start,all_day,day_start+interval '1 day'),
    (who::text||':minute',minute_start,user_minute,minute_start+interval '1 minute'),
    (who::text||':day',day_start,user_day,day_start+interval '1 day'))
  select max(ceil(extract(epoch from (l.retry_at-now_at))))::int into wait_seconds
  from limits l join app_private.pilot_ai_budget b on (b.scope,b.window_start)=(l.scope,l.started)
  where b.requests>=l.limit_count;
  if wait_seconds is not null then return wait_seconds; end if;
  insert into app_private.pilot_ai_budget(scope,window_start,requests) values
    ('all:minute',minute_start,1),('all:day',day_start,1),
    (who::text||':minute',minute_start,1),(who::text||':day',day_start,1)
  on conflict(scope,window_start) do update set requests=pilot_ai_budget.requests+1;
  return 0;
end $$;
revoke all on function public.pilot_ai_reserve(integer,integer,integer,integer) from public,anon,authenticated;
grant execute on function public.pilot_ai_reserve(integer,integer,integer,integer) to authenticated;
select cron.schedule('dongne-ai-budget-retention','23 2 * * *',
  'delete from app_private.pilot_ai_budget where window_start<statement_timestamp()-interval ''2 days''');
