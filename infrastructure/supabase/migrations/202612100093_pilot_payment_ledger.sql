-- Real deposits have their own records. Keep the references needed for refunds
-- even if a user or activity is subsequently removed.
alter table app_private.v7_proposals add column pilot_direct_deposit boolean not null default false;
alter table app_private.v7_proposals drop constraint v7_proposal_roster;
alter table app_private.v7_proposals add constraint v7_proposal_roster check (
  (friend_activity is null and direct_peer is null and not pilot_direct_deposit
    and min_people between 3 and 4 and max_people between min_people and 4)
  or (friend_activity is null and direct_peer is not null and direct_peer is distinct from host
    and min_people=2 and max_people=2 and not open and story_id is null
    and deposit_amount=case when pilot_direct_deposit then 5000 else 0 end)
  or (friend_activity=id and direct_peer is null and not pilot_direct_deposit and not open and story_id is null
    and min_people between 2 and 6 and max_people between min_people and 6 and deposit_amount=5000)
);

create function app_private.v12_set_direct_deposit() returns trigger
language plpgsql set search_path='' as $$
begin
  new.pilot_direct_deposit:=false;
  if new.direct_peer is not null and not app_private.mock() then
    if not app_private.v12_allowed(new.host,'payment') or not app_private.v12_allowed(new.direct_peer,'payment') then
      raise exception '승인된 파일럿 참가자만 새 2인 약속을 제안할 수 있어요.';
    end if;
    new.pilot_direct_deposit:=true;
    new.deposit_amount:=5000;
  end if;
  return new;
end $$;
create trigger v12_set_direct_deposit before insert on app_private.v7_proposals
  for each row execute function app_private.v12_set_direct_deposit();

create table app_private.v12_payments (
  id uuid primary key default gen_random_uuid(),
  proposal uuid not null,
  person uuid not null,
  version int not null check(version>0),
  amount int not null default 5000 check(amount=5000),
  policy_version text not null,
  currency text not null default 'KRW' check(currency='KRW'),
  channel_mode text not null check(channel_mode in ('TEST','LIVE')),
  store_id text not null,
  channel_key text not null,
  transaction_id text unique,
  state text not null default 'PAYMENT_PENDING' check(state in ('PAYMENT_PENDING','PAYMENT_PROCESSING','PAYMENT_FAILED',
    'HELD','REFUND_PENDING','REFUND_PROCESSING','REFUNDED','REFUND_FAILED','PAYMENT_REVIEW')),
  created_at timestamptz not null default statement_timestamp(),
  paid_at timestamptz,
  returned_at timestamptz,
  provider_at timestamptz,
  refund_reason text check(refund_reason in ('CANCELLED','WITHDRAWN','INELIGIBLE','ATTENDED','OPERATOR')),
  pending_until timestamptz not null,
  next_attempt timestamptz default statement_timestamp(),
  retry_count int not null default 0,
  first_cancel_at timestamptz,
  lease uuid,
  review_requested_at timestamptz,
  review_reason text check(length(review_reason) between 1 and 500),
  reviewed_at timestamptz,
  reviewed_by uuid,
  review_result text check(review_result in ('REFUND','CONFIRMED_ATTENDANCE','REJECTED')),
  unique(proposal,person,version)
);
create index v12_payments_due on app_private.v12_payments(next_attempt,id) where next_attempt is not null;
alter table app_private.v12_payments enable row level security;
revoke all on app_private.v12_payments from public,anon,authenticated;

create function app_private.v12_payment_path(p app_private.v7_proposals) returns text
language sql immutable set search_path='' as $$
  select case when p.friend_activity is not null then '/my-group?activity='||p.id
    else '/meeting-proposal/'||p.id end
$$;

create function app_private.v12_payment_eligible(who uuid,p app_private.v7_proposals) returns boolean
language sql stable set search_path='' as $$
  select coalesce(app_private.v12_member(who) and app_private.active(who)
    and app_private.friend_commitment_available(who,p)
    and app_private.v7_safe_roster(who,p)
    and exists(select 1 from app_private.v7_venues v where v.id=p.venue and v.enabled)
    and ((p.friend_activity is not null and exists(select 1 from app_private.friend_group_activities a
        where a.id=p.friend_activity and app_private.friend_activity_visible(a,who) and app_private.friend_intro_complete(who,a.room)))
      -- Pair and route eligibility is checked at creation and acceptance. A
      -- stale discovery route must not prevent payment or an agreed check-in.
      or (p.pilot_direct_deposit and who in (p.host,p.direct_peer))),false)
$$;

create function app_private.v12_queue_refund(pid uuid,who uuid,why text,old_version int default null) returns void
language sql set search_path='' as $$
  update app_private.v12_payments
  set refund_reason=coalesce(refund_reason,why),
    state=case when state='HELD' then 'REFUND_PENDING' else state end,
    next_attempt=case when state='HELD' then statement_timestamp() else next_attempt end,
    retry_count=case when state='HELD' then 0 else retry_count end
  where proposal=pid and (who is null or person=who) and (old_version is null or version=old_version)
    and state in ('HELD','PAYMENT_PENDING','PAYMENT_PROCESSING','PAYMENT_FAILED')
$$;

create function app_private.v12_attention_on_change() returns trigger
language plpgsql set search_path='' as $$
begin
  if tg_op='DELETE' then
    if tg_table_name='v7_proposals' then
      perform app_private.v12_queue_refund(old.id,null,'CANCELLED');
    else
      perform app_private.v12_queue_refund(old.proposal_id,old.user_id,'WITHDRAWN');
    end if;
    return old;
  end if;
  if tg_table_name='v7_proposals' then
    if new.status in ('CANCELLED','INVALIDATED') and new.status is distinct from old.status then
      perform app_private.v12_queue_refund(old.id,null,'CANCELLED');
    elsif new.version<>old.version then
      perform app_private.v12_queue_refund(old.id,null,'CANCELLED',old.version);
    end if;
  elsif new.status='WITHDRAWN' and new.status is distinct from old.status then
    perform app_private.v12_queue_refund(old.proposal_id,old.user_id,'WITHDRAWN');
  end if;
  return new;
end $$;
create trigger v12_proposal_refund after update of status,version or delete on app_private.v7_proposals
  for each row execute function app_private.v12_attention_on_change();
create trigger v12_withdraw_refund after update of status or delete on app_private.v7_participants
  for each row execute function app_private.v12_attention_on_change();

-- The Edge function authenticates the user and supplies the approved channel.
create function public.pilot_payment_begin(who uuid,pid uuid,v int,pg_mode text,pg_store text,pg_channel text)
returns uuid language plpgsql security definer set search_path='' as $$
declare p app_private.v7_proposals; d app_private.v12_payments;
begin
  perform app_private.lock_state();
  if app_private.mock() or not app_private.v12_allowed(who,'payment')
    or not exists(select 1 from app_private.runtime where (environment,pg_mode) in (('staging','TEST'),('production','LIVE'))) then raise exception '현재 보증금 결제를 이용할 수 없어요.'; end if;
  perform app_private.limit_action(who,'pilot_payment_begin',8);
  select * into p from app_private.v7_proposals where id=pid;
  if p.id is null or p.version is distinct from v
    or p.deposit_amount<>5000 or not (p.friend_activity is not null or p.pilot_direct_deposit)
    or p.status not in ('CONSENT_PENDING','CONFIRMED') or p.expires_at<=app_private.clock()
    or not app_private.v12_payment_eligible(who,p)
    or not exists(select 1 from app_private.v7_participants m where (m.proposal_id,m.user_id)=(pid,who) and m.status='INVITED')
  then raise exception '현재 약속에서 참가할 수 없어요. 약속 조건을 확인해 주세요.'; end if;
  insert into app_private.v12_payments(proposal,person,version,pending_until,channel_mode,store_id,channel_key,policy_version)
    values(pid,who,v,p.expires_at,pg_mode,pg_store,pg_channel,(select policy_version from app_private.v12_settings)) on conflict(proposal,person,version) do nothing;
  select * into strict d from app_private.v12_payments where (proposal,person,version)=(pid,who,v);
  if d.state not in ('PAYMENT_PENDING','PAYMENT_FAILED') or d.refund_reason is not null
    or (d.channel_mode,d.store_id,d.channel_key) is distinct from (pg_mode,pg_store,pg_channel)
  then raise exception '기존 결제 기록 또는 운영자 확인이 필요해요.'; end if;
  return d.id;
end $$;

create function public.pilot_payment_lookup(payment uuid,who uuid default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare receipt jsonb;
begin
  select jsonb_build_object('id',p.id,'amount',p.amount,'currency',p.currency,'storeId',p.store_id,
    'channelKey',p.channel_key,'mode',p.channel_mode,'state',p.state,'lease',p.lease,'person',p.person,
    'path',(select app_private.v12_payment_path(a) from app_private.v7_proposals a where a.id=p.proposal))
    into receipt from app_private.v12_payments p where p.id=payment and (who is null or p.person=who);
  if receipt is not null and who is not null then
    perform app_private.limit_action(who,'pilot_payment_lookup',40);
  end if;
  return receipt;
end
$$;

create function app_private.v12_admit_payment(d app_private.v12_payments) returns boolean
language plpgsql set search_path='' as $$
declare p app_private.v7_proposals; roster uuid[]; member_id uuid; activity_room uuid;
begin
  select * into p from app_private.v7_proposals where id=d.proposal;
  if d.refund_reason is not null or p.id is null or p.version<>d.version or p.expires_at<=app_private.clock()
    or d.paid_at>p.expires_at or p.status not in ('CONSENT_PENDING','CONFIRMED') or p.deposit_amount<>d.amount
    or not exists(select 1 from app_private.v7_participants m where (m.proposal_id,m.user_id)=(p.id,d.person) and m.status='INVITED')
    or not app_private.v12_payment_eligible(d.person,p)
  then return false; end if;
  roster:=array_append(app_private.v7_members(p.id),d.person);
  if cardinality(roster)>p.max_people
    or exists(select 1 from unnest(roster) u where not app_private.v12_payment_eligible(u,p))
    or exists(select 1 from unnest(roster) a cross join unnest(roster) b where a<b and app_private.discovery_blocked(a,b))
  then return false; end if;
  update app_private.v7_participants set status='JOINED',consent_version=p.version where (proposal_id,user_id)=(p.id,d.person);
  if p.status='CONSENT_PENDING' and cardinality(roster)<p.min_people then return true; end if;
  select room into activity_room from app_private.friend_group_activities where id=p.friend_activity;
  if p.status='CONSENT_PENDING' then
    update app_private.v7_proposals set status='CONFIRMED' where id=p.id;
    update app_private.friend_group_activities set state='CONFIRMED' where id=p.friend_activity;
    perform app_private.event(d.person,'pilot_activity_confirmed',p.id);
    foreach member_id in array roster loop
      perform app_private.notice(member_id,'활동이 확정됐어요','약속 시간과 체크인 가능한 시간을 확인해 주세요.',app_private.v12_payment_path(p));
    end loop;
  else
    roster:=array[d.person];
  end if;
  foreach member_id in array roster loop
    update app_private.friend_group_ballots set confirmed=true where (activity,uid)=(p.friend_activity,member_id);
    perform app_private.friend_points_record(member_id,'confirmed','confirmed:'||p.id,p.id,activity_room);
  end loop;
  return true;
end $$;

-- Accept a normalized snapshot from the authoritative PG lookup, never a browser or
-- webhook status. The common state lock keeps payment, participant and expiry writes ordered.
create function public.pilot_payment_observe(payment uuid,pg_state text,pg_transaction text,pg_at timestamptz,pg_paid timestamptz)
returns text language plpgsql security definer set search_path='' as $$
declare d app_private.v12_payments; new_state text; target text;
begin
  perform app_private.lock_state();
  select * into d from app_private.v12_payments where id=payment for update;
  if d.id is null then return null; end if;
  if app_private.mock() or d.state='REFUNDED' or pg_at is null
    or (d.provider_at is not null and pg_at<d.provider_at)
    or (pg_state='REFUNDING' and d.state='REFUND_PROCESSING' and pg_at=d.provider_at) then return d.state; end if;
  if pg_state in ('PAID','REFUNDED','REFUNDING') and (pg_transaction is null or pg_paid is null)
    then raise exception '결제 증빙이 충분하지 않아요.'; end if;
  if d.transaction_id is not null and pg_transaction is distinct from d.transaction_id
    and pg_state in ('PAID','REFUNDED','REFUNDING') then pg_state:='MISMATCH'; end if;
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
    paid_at=coalesce(paid_at,pg_paid),provider_at=pg_at,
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

create function public.pilot_payment_claim() returns jsonb
language sql security definer set search_path='' as $$
  with candidates as (
    select p.id from app_private.v12_payments p where p.next_attempt<=statement_timestamp() and not app_private.mock()
    order by p.next_attempt,p.id for update skip locked limit 10
  ), claimed as (
    update app_private.v12_payments p set lease=gen_random_uuid(),next_attempt=statement_timestamp()+interval '4 minutes'
    from candidates where p.id=candidates.id returning p.id,p.lease
  )
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'lease',lease)),'[]') from claimed
$$;

-- Keep a fixed idempotency key for retries. After PortOne's guarantee window,
-- ambiguous cancellations go to reconciliation without another automatic POST.
create function public.pilot_payment_cancel_ready(payment uuid,worker_lease uuid) returns boolean
language plpgsql security definer set search_path='' as $$
declare d app_private.v12_payments;
begin
  select * into d from app_private.v12_payments where id=payment and lease=worker_lease for update;
  if d.id is null or app_private.mock() or d.state not in ('REFUND_PENDING','REFUND_PROCESSING') then return false; end if;
  if d.first_cancel_at<statement_timestamp()-interval '2 hours 45 minutes' then return false; end if;
  update app_private.v12_payments set state='REFUND_PROCESSING',first_cancel_at=coalesce(first_cancel_at,statement_timestamp())
  where id=d.id;
  return true;
end $$;

create function public.pilot_payment_finish(payment uuid,worker_lease uuid) returns void
language plpgsql security definer set search_path='' as $$
declare d app_private.v12_payments; target text;
begin
  select * into d from app_private.v12_payments where id=payment and lease=worker_lease for update;
  if d.id is null then return; end if;
  update app_private.v12_payments set lease=null,retry_count=retry_count+1,next_attempt=case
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

revoke all on function app_private.v12_set_direct_deposit(),app_private.v12_attention_on_change(),
  app_private.v12_payment_path(app_private.v7_proposals),app_private.v12_payment_eligible(uuid,app_private.v7_proposals),
  app_private.v12_queue_refund(uuid,uuid,text,int),app_private.v12_admit_payment(app_private.v12_payments)
  from public,anon,authenticated;
revoke all on function public.pilot_payment_begin(uuid,uuid,int,text,text,text),public.pilot_payment_lookup(uuid,uuid),
  public.pilot_payment_observe(uuid,text,text,timestamptz,timestamptz),public.pilot_payment_claim(),
  public.pilot_payment_cancel_ready(uuid,uuid),public.pilot_payment_finish(uuid,uuid) from public,anon,authenticated;
grant execute on function public.pilot_payment_begin(uuid,uuid,int,text,text,text),public.pilot_payment_lookup(uuid,uuid),
  public.pilot_payment_observe(uuid,text,text,timestamptz,timestamptz),public.pilot_payment_claim(),
  public.pilot_payment_cancel_ready(uuid,uuid),public.pilot_payment_finish(uuid,uuid) to service_role;
