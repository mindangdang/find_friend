create table app_private.v12_email_preferences (
  uid uuid primary key references auth.users on delete cascade,
  agreed_at timestamptz not null default statement_timestamp()
);
create table app_private.v12_manual_deliveries (
  notification uuid primary key references public.notifications on delete cascade,
  owner uuid not null references auth.users on delete cascade,
  operator uuid references auth.users on delete set null,
  reserved_at timestamptz not null default statement_timestamp(),
  sent_at timestamptz
);
alter table app_private.v12_email_preferences enable row level security;
alter table app_private.v12_manual_deliveries enable row level security;

create table app_private.v12_apple_events (
  id text primary key,
  received_at timestamptz not null default statement_timestamp()
);
create table app_private.v12_apple_accounts (
  uid uuid primary key references auth.users on delete cascade,
  relayed_at timestamptz,
  relay_enabled boolean not null default true,
  account_at timestamptz,
  disconnected boolean not null default false
);
alter table app_private.v12_apple_events enable row level security;
alter table app_private.v12_apple_accounts enable row level security;

create function app_private.v12_email_notice(path text, title text) returns boolean
language sql immutable set search_path='' as $$
  select path ~ '^/(groups?|my-group|activity|meeting|meeting-proposal|notifications|friends|joint-requests|connections|conversations|experience-session|experiences|friend-invites)(/|[?]|$)'
    or (path='/' and title in ('새 친구 그룹 제안','친구 그룹이 열렸어요'))
$$;

create table app_private.v12_reminders (
  uid uuid references auth.users on delete cascade,
  entity uuid not null,
  revision int not null,
  kind text not null,
  primary key(uid,entity,revision,kind)
);
alter table app_private.v12_reminders enable row level security;

create function app_private.v12_remind() returns void
language plpgsql security definer set search_path='' as $$
declare now_at timestamptz:=statement_timestamp();
begin
  if app_private.mock() or (select environment from app_private.runtime) not in ('staging','production') then return; end if;
  with due as materialized (
    select u.user_id uid,p.id entity,p.version revision,n.kind,n.title,n.body,app_private.v12_payment_path(p) path
    from app_private.v7_proposals p join app_private.v7_participants u on u.proposal_id=p.id
    cross join public.app_config c
    cross join lateral (
      select 'deposit_due','보증금 납부가 곧 마감돼요','참가 조건과 결제 마감 시각을 확인해 주세요.'
      where p.status in ('CONSENT_PENDING','CONFIRMED') and u.status='INVITED' and p.expires_at>now_at
        and (not p.pilot_direct_deposit or p.status='CONSENT_PENDING')
        and p.expires_at<=now_at+interval '6 hours' and app_private.v12_allowed(u.user_id,'payment')
      union all
      select 'activity_soon','약속이 다가오고 있어요','시작 시간과 만날 장소를 확인해 주세요.'
      where p.status='CONFIRMED' and u.status='JOINED' and u.checked_at is null
        and p.starts_at>now_at+make_interval(mins=>c.checkin_before) and p.starts_at<=now_at+interval '24 hours'
      union all
      select 'check_in_open','위치로 참석을 확인할 수 있어요','현장에서 앱을 열고 위치 권한을 허용해 주세요.'
      where p.status='CONFIRMED' and u.status='JOINED' and u.checked_at is null
        and p.starts_at between now_at-make_interval(mins=>c.checkin_after) and now_at+make_interval(mins=>c.checkin_before)
    ) n(kind,title,body)
    where (p.friend_activity is not null or p.pilot_direct_deposit) and app_private.v7_safe_roster(u.user_id,p)
  ), recorded as (
    insert into app_private.v12_reminders(uid,entity,revision,kind)
    select d.uid,d.entity,d.revision,d.kind from due d where app_private.v12_member(d.uid)
    on conflict do nothing returning uid,entity,revision,kind
  )
  insert into public.notifications(user_id,title,body,path,created_at)
    select d.uid,d.title,d.body,d.path,now_at from recorded join due d using(uid,entity,revision,kind);
end $$;
select cron.schedule('dongne-pilot-reminders','*/10 * * * *','select app_private.v12_remind()');
revoke all on function app_private.v12_remind() from public,anon,authenticated,service_role;

create function public.pilot_operations(action text, body jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare who uuid:=auth.uid(); notification_id uuid; recipient uuid; address text; settings app_private.v12_settings;
begin
  if who is null or app_private.mock() or jsonb_typeof(body) is distinct from 'object' or length(body::text)>512
    then raise exception '파일럿 운영 요청을 확인해 주세요.'; end if;
  perform app_private.limit_action(who,'v12_pilot_operations',40);
  if action='email_preference' then
    return jsonb_build_object('enabled',exists(select 1 from app_private.v12_email_preferences where uid=who));
  elsif action='email_consent' and jsonb_typeof(body->'enabled')='boolean' then
    perform app_private.lock_state();
    if (body->>'enabled')::boolean then
      if not app_private.v12_member(who) or not exists(select 1 from auth.users u
        where u.id=who and u.email_confirmed_at is not null and u.email is not null
          and not (lower(u.email) like '%@privaterelay.appleid.com' and exists(
            select 1 from app_private.v12_apple_accounts where uid=who and (not relay_enabled or disconnected))))
        then raise exception '승인된 계정과 확인된 이메일이 필요해요.'; end if;
      insert into app_private.v12_email_preferences(uid) values(who) on conflict do nothing;
      if found then perform app_private.event(who,'pilot_email_allowed'); end if;
    else
      delete from app_private.v12_email_preferences where uid=who;
      if found then perform app_private.event(who,'pilot_email_withdrawn'); end if;
    end if;
    return '{"ok":true}'::jsonb;
  end if;
  if not app_private.v12_admin(who) then raise exception '운영자 2단계 인증이 필요해요.'; end if;
  case action
  when 'status' then
    select * into settings from app_private.v12_settings;
    return jsonb_build_object('matching',settings.matching,'payment',settings.payment,'recruitment',settings.recruitment,
      'waiting',(select count(*) from app_private.friend_group_queue q where q.state='WAITING' and app_private.v12_member(q.uid)),
      'offers',(select count(distinct q.match) from app_private.friend_group_queue q
        where q.state in ('PROPOSED','ACCEPTED') and app_private.v12_member(q.uid)),
      'groups',(select count(distinct q.match) from app_private.friend_group_queue q
        where q.state='ACTIVE' and app_private.v12_member(q.uid)),
      'scheduled',(select count(*) from app_private.v7_proposals p where (p.friend_activity is not null or p.pilot_direct_deposit)
        and p.status='CONFIRMED' and p.starts_at>=statement_timestamp() and app_private.v12_member(p.host)),
      'paid', (select count(*) from app_private.v12_payments where paid_at is not null and channel_mode='LIVE'),
      'returned', (select count(*) from app_private.v12_payments where returned_at is not null and channel_mode='LIVE'),
      'review', (select count(*) from app_private.v12_payments where state in ('PAYMENT_REVIEW','REFUND_FAILED')));
  when 'participant' then
    recipient:=(body->>'uid')::uuid;
    return coalesce((select jsonb_build_object('status',u.status,
      'identity',exists(select 1 from public.identity_verifications i where i.user_id=recipient and i.verified_at=u.identity_at and i.provider='portone_v2'),
      'face',case when u.face_at is not null then 'VERIFIED' else f.state end,
      'approved',coalesce(m.approved,false),
      'matchState',q.state,
      'lastMatchFailure',(select case l.event when 'friend_group_offer_expired' then '응답 기한 만료'
        when 'friend_group_ineligible' then '참가 조건 변경' when 'friend_group_declined' then '참가 거절' end
        from public.audit_logs l where l.actor=recipient and l.created_at>=q.joined_at
        and l.event in ('friend_group_offer_expired','friend_group_ineligible','friend_group_declined')
        order by l.created_at desc,l.id desc limit 1),
      'phoneChange',exists(select 1 from app_private.v12_phone_change_windows w where w.uid=recipient
        and w.expires_at>statement_timestamp()))
      from public.private_user_data u left join app_private.v12_face_submissions f on f.uid=u.user_id
      left join app_private.v12_pilot_members m on m.uid=u.user_id
      left join app_private.friend_group_queue q on q.uid=u.user_id where u.user_id=recipient),'{}');
  when 'phone_change' then
    recipient:=(body->>'uid')::uuid;
    perform app_private.lock_state();
    if recipient=who or not app_private.v12_member(recipient) or jsonb_typeof(body->'enabled') is distinct from 'boolean'
      then raise exception '승인된 참가자의 본인 확인 요청을 검토해 주세요.'; end if;
    delete from app_private.v12_identity_attempts where uid=recipient and phone_change and verified_at is null;
    if (body->>'enabled')::boolean then
      insert into app_private.v12_phone_change_windows(uid,expires_at) values(recipient,statement_timestamp()+interval '30 minutes')
        on conflict(uid) do update set expires_at=excluded.expires_at;
      perform app_private.event(who,'pilot_phone_change_allowed',recipient);
    else
      delete from app_private.v12_phone_change_windows where uid=recipient;
      perform app_private.event(who,'pilot_phone_change_revoked',recipient);
    end if;
    return '{"ok":true}'::jsonb;
  when 'email_queue' then
    return coalesce((select jsonb_agg(to_jsonb(v)) from (
      select n.id,n.title,n.created_at from public.notifications n
      join app_private.v12_email_preferences e on e.uid=n.user_id and n.created_at>=e.agreed_at
      left join app_private.v12_manual_deliveries d on d.notification=n.id
      where n.read_at is null and n.created_at>=statement_timestamp()-interval '24 hours'
        and (d.notification is null or d.operator=who and d.sent_at is null)
        and app_private.v12_member(n.user_id)
        and app_private.v12_email_notice(n.path,n.title)
      order by n.created_at limit 30
    ) v),'[]');
  when 'email_reserve', 'email_sent' then
    notification_id:=(body->>'id')::uuid;
    perform app_private.lock_state();
    select n.user_id,u.email into recipient,address from public.notifications n
      join auth.users u on u.id=n.user_id and u.email_confirmed_at is not null
      join app_private.v12_email_preferences e on e.uid=n.user_id and n.created_at>=e.agreed_at
      where n.id=notification_id and n.created_at>=statement_timestamp()-interval '24 hours'
        and (action='email_sent' or n.read_at is null)
        and app_private.v12_member(n.user_id)
        and app_private.v12_email_notice(n.path,n.title);
    if recipient is null or address is null then raise exception '수신 동의와 최신 알림을 확인해 주세요.'; end if;
    if action='email_reserve' then
      if exists(select 1 from app_private.v12_manual_deliveries d where d.owner=recipient
        and d.notification<>notification_id and d.reserved_at>statement_timestamp()-interval '1 hour')
        then raise exception '최근 안내를 확인한 후 한 시간 뒤 다시 시도해 주세요.'; end if;
      insert into app_private.v12_manual_deliveries(notification,owner,operator)
        values(notification_id,recipient,who) on conflict do nothing;
      if found then perform app_private.event(who,'pilot_manual_email_reserved',notification_id); end if;
      if not exists(select 1 from app_private.v12_manual_deliveries d where d.notification=notification_id
        and d.operator=who and d.sent_at is null) then raise exception '이미 처리 중이거나 전달된 알림이에요.'; end if;
      return jsonb_build_object('email',address);
    end if;
    update app_private.v12_manual_deliveries set sent_at=statement_timestamp()
      where notification=notification_id and operator=who and sent_at is null;
    if not found then raise exception '전달 예약 기록을 확인해 주세요.'; end if;
    perform app_private.event(who,'pilot_manual_email_sent',notification_id);
    return '{"ok":true}'::jsonb;
  else raise exception '운영 작업을 확인해 주세요.';
  end case;
end $$;

create function app_private.v12_photo_maintenance() returns void
language plpgsql security definer set search_path='' as $$
declare endpoint text; worker text;
begin
  if app_private.mock() or to_regclass('vault.decrypted_secrets') is null
    or to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') is null
    or not (exists(select 1 from app_private.v12_photo_cleanup)
        or exists(select 1 from app_private.v12_face_uploads where expires_at<=statement_timestamp())) then return; end if;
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
select cron.schedule('dongne-pilot-photo-cleanup','*/10 * * * *','select app_private.v12_photo_maintenance()');

revoke all on function public.pilot_operations(text,jsonb),app_private.v12_photo_maintenance() from public,anon,authenticated;
grant execute on function public.pilot_operations(text,jsonb) to authenticated;

create function public.pilot_apple_event(event_id text, subject text, kind text, occurred_at timestamptz) returns void
language plpgsql security definer set search_path='' as $$
declare account uuid;
begin
  if (select environment from app_private.runtime) not in ('staging','production') or app_private.mock()
    or event_id is null or length(event_id) not between 1 and 180 or subject is null or length(subject) not between 1 and 180
    or occurred_at is null or occurred_at>statement_timestamp()+interval '2 minutes'
    or coalesce(kind,'') not in ('email-enabled','email-disabled','consent-revoked','account-deleted')
    then raise exception 'Apple account event unavailable'; end if;
  perform app_private.lock_state();
  select user_id into account from auth.identities where provider='apple' and provider_id=subject;
  insert into app_private.v12_apple_events(id) values(event_id) on conflict do nothing;
  if not found or account is null then return; end if;
  if kind in ('email-enabled','email-disabled') then
    insert into app_private.v12_apple_accounts(uid,relayed_at,relay_enabled)
      values(account,occurred_at,kind='email-enabled') on conflict(uid) do update
      set relayed_at=excluded.relayed_at,relay_enabled=excluded.relay_enabled
      where v12_apple_accounts.relayed_at is null or v12_apple_accounts.relayed_at<excluded.relayed_at;
    if not found then return; end if;
    if kind='email-disabled' then
      delete from app_private.v12_email_preferences where uid=account and exists(select 1 from auth.users
        where id=account and lower(email) like '%@privaterelay.appleid.com');
    end if;
  else
    insert into app_private.v12_apple_accounts(uid,account_at,disconnected)
      values(account,occurred_at,true) on conflict(uid) do update
      set account_at=excluded.account_at,disconnected=excluded.disconnected
      where v12_apple_accounts.account_at is null or v12_apple_accounts.account_at<excluded.account_at;
    if not found then return; end if;
    delete from auth.sessions where user_id=account;
    if exists(select 1 from auth.identities where user_id=account and provider<>'apple') then
      delete from auth.identities where user_id=account and provider='apple' and provider_id=subject;
    else
      update public.private_user_data set status='RESTRICTED' where user_id=account and status in ('PENDING','ACTIVE');
    end if;
    delete from app_private.v12_email_preferences where uid=account and exists(select 1 from auth.users
      where id=account and lower(email) like '%@privaterelay.appleid.com');
  end if;
  perform app_private.event(null,'pilot_apple_'||replace(kind,'-','_'),account);
end $$;

revoke all on function public.pilot_apple_event(text,text,text,timestamptz) from public,anon,authenticated;
grant execute on function public.pilot_apple_event(text,text,text,timestamptz) to service_role;
