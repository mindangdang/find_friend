-- Liveness acknowledges only authorized, completed Edge work, independently of a successful cron dispatch.
create table app_private.pilot_worker_health (
  worker text primary key check(worker in ('payments','photos')),
  succeeded_at timestamptz not null
);
alter table app_private.pilot_worker_health enable row level security;
revoke all on app_private.pilot_worker_health from public,anon,authenticated;

create function public.pilot_health(action text default 'status', worker text default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  mode text;
  jobs jsonb;
  workers jsonb;
  finance jsonb;
begin
  if action='heartbeat' then
    if auth.role() is distinct from 'service_role' or worker is null or worker not in ('payments','photos') then
      raise insufficient_privilege;
    end if;
    insert into app_private.pilot_worker_health values(worker,statement_timestamp())
      on conflict on constraint pilot_worker_health_pkey do update set succeeded_at=excluded.succeeded_at;
  elsif action is distinct from 'status' or not (coalesce(auth.role()='service_role',false) or app_private.v12_admin(auth.uid())) then
    raise insufficient_privilege;
  end if;
  select environment into mode from app_private.runtime;
  select jsonb_object_agg(expected.name,jsonb_build_object('enabled',coalesce(j.active,false),
    'succeededAt',r.succeeded_at,'healthy',coalesce(j.active and r.succeeded_at>=statement_timestamp()-expected.max_age,false))) into jobs
  from (values ('dongne-friend-group-match',interval '25 minutes'),('dongne-friend-group-commitments',interval '15 minutes'),
    ('dongne-pilot-reminders',interval '25 minutes'),('dongne-pilot-payments',interval '5 minutes'),
    ('dongne-pilot-photo-cleanup',interval '25 minutes'),('dongne-maintenance',interval '5 minutes')) expected(name,max_age)
  left join cron.job j on j.jobname=expected.name
  left join lateral (select end_time as succeeded_at from cron.job_run_details d where d.jobid=j.jobid and d.status='succeeded'
    and d.end_time>=statement_timestamp()-interval '1 day' order by d.runid desc limit 1) r on true;
  select jsonb_object_agg(expected.name,jsonb_build_object('succeededAt',w.succeeded_at,
    'healthy',coalesce(w.succeeded_at>=statement_timestamp()-expected.max_age,false))) into workers
  from (values ('payments',interval '5 minutes'),('photos',interval '30 minutes')) expected(name,max_age)
  left join app_private.pilot_worker_health w on w.worker=expected.name;
  select jsonb_build_object(
    'paymentReview',count(*) filter(where state='PAYMENT_REVIEW'),
    'refundFailed',count(*) filter(where state='REFUND_FAILED'),
    'refundDelayed',count(*) filter(where state in ('REFUND_PENDING','REFUND_PROCESSING')
      and coalesce(first_cancel_at, next_attempt)<statement_timestamp()-interval '1 hour'),
    'paymentRecheckDue',count(*) filter(where state in ('PAYMENT_PENDING','PAYMENT_PROCESSING')
      and next_attempt<statement_timestamp()-interval '5 minutes')) into finance
  from app_private.v12_payments where channel_mode=case mode when 'production' then 'LIVE' when 'staging' then 'TEST' end;
  return jsonb_build_object('environment',mode,'database',true,'cron',jobs,'workers',workers,'finance',finance,
    'photoCleanupPending',(select count(*) from app_private.v12_photo_cleanup),
    'policyConfigured',(select policy_version is not null from app_private.v12_settings));
end $$;

revoke all on function public.pilot_health(text,text) from public,anon,authenticated;
grant execute on function public.pilot_health(text,text) to authenticated,service_role;

-- Dispatch authenticated liveness checks when the hosted queues are idle.
create or replace function app_private.v12_payment_maintenance() returns void
language plpgsql set search_path='' as $$
declare endpoint text; worker text;
begin
  if app_private.mock() then return; end if;
  perform app_private.lock_state();
  update app_private.v7_proposals set status='CANCELLED' where id in (
    select id from app_private.v7_proposals p where pilot_direct_deposit
      and ((p.status in ('PROPOSED','CONSENT_PENDING') and p.expires_at<=app_private.clock())
        or (p.status='CONFIRMED' and p.starts_at>app_private.clock()
          and not app_private.v7_safe_roster(p.host,p)
          and not exists(select 1 from app_private.v7_participants m where m.proposal_id=p.id and m.checked_at is not null)))
    order by expires_at limit 100);
  if to_regclass('vault.decrypted_secrets') is null or to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') is null
    or (select environment from app_private.runtime) not in ('staging','production')
    or (not exists(select 1 from app_private.v12_payments where next_attempt<=statement_timestamp()
      and (lease_expires_at is null or lease_expires_at<=statement_timestamp()))
      and exists(select 1 from app_private.pilot_worker_health where pilot_worker_health.worker='payments'
        and succeeded_at>statement_timestamp()-interval '2 minutes'))
  then return; end if;
  execute $vault$
    select max(decrypted_secret) filter(where name='dongne_payment_worker_endpoint'),
      max(decrypted_secret) filter(where name='dongne_payment_worker_secret')
    from vault.decrypted_secrets where name in ('dongne_payment_worker_endpoint','dongne_payment_worker_secret')
  $vault$ into endpoint,worker;
  if endpoint !~ '^https://[a-z0-9.-]+/functions/v1/pilot-payments/worker$' or length(worker)<32 then return; end if;
  if endpoint is not null and worker is not null then
    execute 'select net.http_post(url:=$1,headers:=$2,body:=$3,timeout_milliseconds:=140000)'
      using endpoint,jsonb_build_object('Content-Type','application/json','x-pilot-worker-secret',worker),'{}'::jsonb;
  end if;
end $$;

create or replace function app_private.v12_photo_maintenance() returns void
language plpgsql security definer set search_path='' as $$
declare endpoint text; worker text;
begin
  if app_private.mock() or to_regclass('vault.decrypted_secrets') is null
    or to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') is null
    or (select environment from app_private.runtime) not in ('staging','production') then return; end if;
  execute $vault$
    select max(decrypted_secret) filter(where name='dongne_photo_worker_endpoint'),
      max(decrypted_secret) filter(where name='dongne_photo_worker_secret')
    from vault.decrypted_secrets where name in ('dongne_photo_worker_endpoint','dongne_photo_worker_secret')
  $vault$ into endpoint,worker;
  if endpoint is not null and endpoint ~ '^https://[a-z0-9.-]+/functions/v1/pilot-verification$' and length(worker)>=32 then
    execute 'select net.http_post(url:=$1,params:=$2,headers:=$3,body:=$4)'
      using endpoint,'{"action":"photo-cleanup"}'::jsonb,
        jsonb_build_object('Authorization','Bearer '||worker,'Content-Type','application/json'),'{}'::jsonb;
  end if;
end $$;
