-- Separate work scheduling from ownership so an observation cannot shorten a live refund lease.
alter table app_private.v12_payments add column lease_expires_at timestamptz;

update app_private.v12_payments set
  lease_expires_at=case when next_attempt is not null then statement_timestamp()+interval '4 minutes' end,
  lease=case when next_attempt is not null then lease end
where lease is not null;

create or replace function public.pilot_payment_lookup(payment uuid,who uuid default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare receipt jsonb;
begin
  select jsonb_build_object('id',p.id,'amount',p.amount,'currency',p.currency,'storeId',p.store_id,
    'channelKey',p.channel_key,'mode',p.channel_mode,'state',p.state,'person',p.person,
    'transactionId',p.transaction_id,'paidAt',p.paid_at,
    'path',(select app_private.v12_payment_path(a) from app_private.v7_proposals a where a.id=p.proposal))
    into receipt from app_private.v12_payments p where p.id=payment and (who is null or p.person=who);
  if receipt is not null and who is not null then
    perform app_private.limit_action(who,'pilot_payment_lookup',40);
  end if;
  return receipt;
end
$$;

create or replace function public.pilot_payment_observe(payment uuid,pg_state text,pg_transaction text,pg_at timestamptz,pg_paid timestamptz)
returns text language plpgsql security definer set search_path='' as $$
declare d app_private.v12_payments; new_state text; target text;
begin
  perform app_private.lock_state();
  select * into d from app_private.v12_payments where id=payment for update;
  if d.id is null then return null; end if;
  if app_private.mock() or d.state='REFUNDED' or pg_at is null
    or not isfinite(pg_at) or pg_at>statement_timestamp()+interval '1 minute'
    or (d.provider_at is not null and pg_at<d.provider_at)
    or (pg_state='REFUNDING' and d.state='REFUND_PROCESSING' and pg_at=d.provider_at) then return d.state; end if;
  if pg_state in ('PAID','REFUNDED','REFUNDING') and (nullif(pg_transaction,'') is null or pg_paid is null
    or not isfinite(pg_paid) or pg_paid>pg_at)
    then raise exception '결제 증빙이 충분하지 않아요.'; end if;
  if pg_state in ('PAID','REFUNDED','REFUNDING') and (
    (d.transaction_id is not null and pg_transaction is distinct from d.transaction_id)
    or (d.paid_at is not null and pg_paid is distinct from d.paid_at)) then pg_state:='MISMATCH'; end if;
  if pg_state='MISMATCH' and d.state='PAYMENT_REVIEW' then return d.state;
  elsif pg_state='MISMATCH' then
    new_state:='PAYMENT_REVIEW';
  elsif pg_state='PROCESSING' and d.state in ('PAYMENT_PENDING','PAYMENT_FAILED') then
    new_state:='PAYMENT_PROCESSING';
  elsif pg_state='FAILED' and d.state in ('PAYMENT_PENDING','PAYMENT_PROCESSING') then
    new_state:='PAYMENT_FAILED';
  elsif pg_state='PAID' and d.state in ('PAYMENT_PENDING','PAYMENT_PROCESSING','PAYMENT_FAILED') then
    d.paid_at:=pg_paid;
    if app_private.v12_admit_payment(d) then
      new_state:='HELD';
      perform app_private.event(d.person,'pilot_deposit_paid',d.proposal);
    else
      new_state:='REFUND_PENDING';
      d.refund_reason:=coalesce(d.refund_reason,'INELIGIBLE');
    end if;
  elsif pg_state='REFUNDING' and d.state in ('HELD','REFUND_PENDING','REFUND_PROCESSING') then
    new_state:='REFUND_PROCESSING';
  elsif pg_state='REFUNDED' then
    new_state:='REFUNDED';
    if d.refund_reason is null and exists(select 1 from app_private.v7_participants m
      where (m.proposal_id,m.user_id,m.consent_version)=(d.proposal,d.person,d.version) and m.status='JOINED')
      and not exists(select 1 from app_private.v7_participants m where m.proposal_id=d.proposal and m.checked_at is not null) then
      if exists(select 1 from app_private.v7_proposals p where p.id=d.proposal and p.friend_activity is not null) then
        perform app_private.friend_commitment_cancel(d.proposal);
      else
        update app_private.v7_proposals set status='CANCELLED'
        where id=d.proposal and status in ('CONSENT_PENDING','CONFIRMED');
      end if;
    end if;
  else
    return d.state;
  end if;
  update app_private.v12_payments set state=new_state,transaction_id=case when new_state='PAYMENT_REVIEW' then transaction_id
      else coalesce(pg_transaction,transaction_id) end,
    paid_at=case when new_state='PAYMENT_REVIEW' then paid_at else coalesce(paid_at,pg_paid) end,provider_at=pg_at,
    lease=case when new_state in ('HELD','REFUNDED','PAYMENT_REVIEW') then null else lease end,
    lease_expires_at=case when new_state in ('HELD','REFUNDED','PAYMENT_REVIEW') then null else lease_expires_at end,
    returned_at=case when new_state='REFUNDED' then pg_at else returned_at end,
    refund_reason=d.refund_reason,retry_count=case when new_state='REFUND_PENDING' then 0 else retry_count end,
    next_attempt=case
      when new_state in ('HELD','REFUNDED','PAYMENT_REVIEW') then null
      when new_state='REFUND_PENDING' then statement_timestamp()
      when new_state='REFUND_PROCESSING' then statement_timestamp()+interval '2 minutes'
      else next_attempt end
    where id=d.id;
  select app_private.v12_payment_path(p) into target from app_private.v7_proposals p where p.id=d.proposal;
  if new_state='REFUNDED' then
    perform app_private.event((select id from auth.users where id=d.person),'pilot_deposit_returned',d.proposal);
    if target is not null and exists(select 1 from public.private_user_data where user_id=d.person) then
      perform app_private.notice(d.person,'보증금이 반환됐어요','결제 수단에 따라 카드 내역 반영에는 시간이 걸릴 수 있어요.',target);
    end if;
  elsif new_state='PAYMENT_REVIEW' then
    perform app_private.event(null,'pilot_payment_manual_review',d.proposal);
  end if;
  return new_state;
end $$;

create or replace function public.pilot_payment_claim() returns jsonb
language sql security definer set search_path='' as $$
  with candidates as (
    select p.id from app_private.v12_payments p where p.next_attempt<=statement_timestamp() and not app_private.mock()
      and (p.lease_expires_at is null or p.lease_expires_at<=statement_timestamp())
    order by p.next_attempt,p.id for update skip locked limit 10
  ), claimed as (
    update app_private.v12_payments p set lease=gen_random_uuid(),lease_expires_at=statement_timestamp()+interval '4 minutes'
    from candidates where p.id=candidates.id returning p.id,p.lease
  )
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'lease',lease)),'[]') from claimed
$$;

create or replace function public.pilot_payment_cancel_ready(payment uuid,worker_lease uuid) returns boolean
language plpgsql security definer set search_path='' as $$
declare d app_private.v12_payments;
begin
  select * into d from app_private.v12_payments where id=payment and lease=worker_lease
    and lease_expires_at>statement_timestamp() for update;
  if d.id is null or app_private.mock() or d.state not in ('REFUND_PENDING','REFUND_PROCESSING') then return false; end if;
  if d.first_cancel_at<statement_timestamp()-interval '2 hours 45 minutes' then return false; end if;
  update app_private.v12_payments set state='REFUND_PROCESSING',first_cancel_at=coalesce(first_cancel_at,statement_timestamp())
  where id=d.id;
  return true;
end $$;

create or replace function public.pilot_payment_finish(payment uuid,worker_lease uuid) returns void
language plpgsql security definer set search_path='' as $$
declare d app_private.v12_payments; target text;
begin
  select * into d from app_private.v12_payments where id=payment and lease=worker_lease
    and lease_expires_at>statement_timestamp() for update;
  if d.id is null then return; end if;
  update app_private.v12_payments set lease=null,lease_expires_at=null,retry_count=retry_count+1,next_attempt=case
    when state in ('PAYMENT_PENDING','PAYMENT_PROCESSING','PAYMENT_FAILED') and statement_timestamp()<pending_until+interval '3 days'
      then statement_timestamp()+case when statement_timestamp()>pending_until then interval '2 hours' else interval '5 minutes' end
    when state in ('REFUND_PENDING','REFUND_PROCESSING') and retry_count<24
      and (first_cancel_at is null or first_cancel_at>statement_timestamp()-interval '2 hours 45 minutes')
      then statement_timestamp()+interval '5 minutes'
    else null end,
    state=case
      when state in ('PAYMENT_PENDING','PAYMENT_PROCESSING') and statement_timestamp()>=pending_until+interval '3 days' then 'PAYMENT_FAILED'
      when state in ('REFUND_PENDING','REFUND_PROCESSING') and (retry_count>=24
        or first_cancel_at<=statement_timestamp()-interval '2 hours 45 minutes') then 'REFUND_FAILED'
      else state end
    where id=d.id returning state into d.state;
  if d.state='REFUND_FAILED' and d.retry_count<=24 then
    perform app_private.event(null,'pilot_refund_review_required',d.proposal);
    select app_private.v12_payment_path(p) into target from app_private.v7_proposals p where p.id=d.proposal;
    if target is not null and exists(select 1 from public.private_user_data where user_id=d.person) then
      perform app_private.notice(d.person,'보증금 반환을 확인하고 있어요','반환 상태를 확인한 뒤 안내할게요.',target);
    end if;
  end if;
end $$;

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
    or not exists(select 1 from app_private.v12_payments where next_attempt<=statement_timestamp()
      and (lease_expires_at is null or lease_expires_at<=statement_timestamp()))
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
