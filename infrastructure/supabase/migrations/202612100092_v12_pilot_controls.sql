alter table app_private.runtime add column environment text not null default 'local'
  check(environment in ('local','staging','production'));
alter table app_private.runtime add constraint runtime_fixture_isolation
  check(environment='local' or (not mock and test_now is null));

create table app_private.v12_settings (
  singleton boolean primary key default true check(singleton),
  matching boolean not null default false,
  payment boolean not null default false,
  recruitment boolean not null default false,
  identity_verification boolean not null default false,
  face_review boolean not null default false,
  policy_version text,
  terms_url text check(terms_url like 'https://%'),
  privacy_url text check(privacy_url like 'https://%'),
  check(policy_version is null or (length(policy_version) between 1 and 40 and terms_url is not null and privacy_url is not null))
);
insert into app_private.v12_settings default values;
create table app_private.v12_policy_acceptances (
  uid uuid references public.private_user_data(user_id) on delete cascade,
  version text not null,
  accepted_at timestamptz not null default statement_timestamp(),
  primary key(uid,version)
);
create table app_private.v12_pilot_members (
  uid uuid primary key references public.private_user_data(user_id) on delete cascade,
  approved boolean not null,
  updated_by uuid references auth.users on delete set null,
  updated_at timestamptz not null default statement_timestamp()
);
alter table app_private.v12_settings enable row level security;
alter table app_private.v12_policy_acceptances enable row level security;
alter table app_private.v12_pilot_members enable row level security;

create function app_private.v12_admin(who uuid) returns boolean language sql stable set search_path='' as $$
  select coalesce(app_private.is_admin(who),false)
    and (app_private.mock() or auth.jwt()->>'aal'='aal2') is true
$$;

create function app_private.v12_member(who uuid) returns boolean language sql stable set search_path='' as $$
  select coalesce(app_private.mock(),false) or exists (
    select 1 from app_private.v12_pilot_members m join public.private_user_data u on u.user_id=m.uid
    join public.identity_verifications i on i.user_id=u.user_id and i.verified_at=u.identity_at and i.provider='portone_v2'
    join public.face_verifications f on f.user_id=u.user_id and f.verified_at=u.face_at and f.provider='operator_review'
    where m.uid=who and m.approved and app_private.active(who)
  )
$$;

create function app_private.v12_enabled(capability text) returns boolean language sql stable set search_path='' as $$
  select coalesce(app_private.mock(),false) or exists (
    select 1 from app_private.runtime r cross join app_private.v12_settings s
    where r.environment in ('staging','production') and s.policy_version is not null
      and case capability when 'matching' then s.matching when 'payment' then s.payment
        when 'recruitment' then s.recruitment when 'identity' then s.identity_verification
        when 'face' then s.face_review else false end
  )
$$;

create function app_private.v12_allowed(who uuid, capability text) returns boolean language sql stable set search_path='' as $$
  select app_private.v12_enabled(capability) and (app_private.mock() or
    app_private.v12_member(who) and exists (
      select 1 from app_private.v12_policy_acceptances a cross join app_private.v12_settings s where a.uid=who and a.version=s.policy_version
    ))
$$;

create function public.pilot_access(action text, body jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare who uuid:=auth.uid(); target uuid; enabled boolean; settings app_private.v12_settings;
begin
  if jsonb_typeof(body) is distinct from 'object' or length(body::text)>512 then raise exception '파일럿 요청을 확인해 주세요.'; end if;
  select * into settings from app_private.v12_settings;
  if action='status' then
    return jsonb_build_object('matching',app_private.v12_allowed(who,'matching'),
      'payment',app_private.v12_allowed(who,'payment'),'member',who is not null and app_private.v12_member(who),
      'policyVersion',settings.policy_version,'termsUrl',settings.terms_url,'privacyUrl',settings.privacy_url,
      'consented',exists(select 1 from app_private.v12_policy_acceptances a where a.uid=who and a.version=settings.policy_version),
      'identity',app_private.v12_enabled('identity'),'face',app_private.v12_enabled('face'));
  end if;
  if who is null or app_private.mock() then raise exception '파일럿 계정을 확인해 주세요.'; end if;
  if action='visit' then
    if app_private.v12_member(who) and (select environment from app_private.runtime)='production' then
      perform app_private.lock_state();
      if not exists(select 1 from public.audit_logs where actor=who and event='pilot_member_visited'
        and created_at>=date_trunc('day',statement_timestamp(),'Asia/Seoul')) then
        perform app_private.event(who,'pilot_member_visited');
      end if;
    end if;
    return '{"ok":true}'::jsonb;
  end if;
  perform app_private.lock_state();
  select * into settings from app_private.v12_settings;
  perform app_private.limit_action(who,'v12_pilot_access',20);
  if action='consent' and body->>'version'=settings.policy_version and settings.terms_url is not null and settings.privacy_url is not null and body->'agreed'='true'::jsonb then
    insert into public.private_user_data(user_id,terms_at) values(who,statement_timestamp()) on conflict(user_id) do nothing;
    if found then perform app_private.event(who,'signup_started'); end if;
    if not exists(select 1 from public.private_user_data where user_id=who and status in ('PENDING','ACTIVE')) then
      raise exception '계정 상태를 확인해 주세요.';
    end if;
    update public.private_user_data set terms_at=statement_timestamp() where user_id=who and terms_at is null;
    insert into app_private.v12_policy_acceptances(uid,version) values(who,settings.policy_version) on conflict do nothing;
  elsif action='approve' and app_private.v12_admin(who) and jsonb_typeof(body->'enabled')='boolean' then
    target:=(body->>'uid')::uuid;
    enabled:=(body->>'enabled')::boolean;
    if enabled and (not app_private.active(target) or not exists (
      select 1 from public.identity_verifications i join public.private_user_data u using(user_id)
      join public.face_verifications f on f.user_id=u.user_id and f.verified_at=u.face_at and f.provider='operator_review'
      where i.user_id=target and i.verified_at=u.identity_at and i.provider='portone_v2'
    )) then raise exception '실제 인증이 완료된 계정만 승인할 수 있어요.'; end if;
    insert into app_private.v12_pilot_members(uid,approved,updated_by) values(target,enabled,who)
      on conflict(uid) do update set approved=excluded.approved,updated_by=who,updated_at=statement_timestamp();
    perform app_private.event(who,case when enabled then 'pilot_approved' else 'pilot_revoked' end,target);
  elsif action='switch' and app_private.v12_admin(who) and jsonb_typeof(body->'enabled')='boolean' then
    enabled:=(body->>'enabled')::boolean;
    if body->>'capability'='matching' then update app_private.v12_settings set matching=enabled;
    elsif body->>'capability'='payment' then update app_private.v12_settings set payment=enabled;
    elsif body->>'capability'='recruitment' then update app_private.v12_settings set recruitment=enabled;
    else raise exception '파일럿 기능을 확인해 주세요.'; end if;
    perform app_private.event(who,'pilot_'||(body->>'capability')||case when enabled then '_enabled' else '_disabled' end);
  else
    raise exception '요청한 파일럿 작업을 할 수 없어요.';
  end if;
  return '{"ok":true}'::jsonb;
end $$;

create or replace function app_private.friend_match_eligible(q app_private.friend_group_queue) returns boolean
language sql stable set search_path='' as $$
  select q.disclosure_at is not null and q.share_basics and q.share_photo
    and app_private.friend_match_profile(q.uid)
    and (q.state='ACTIVE' or app_private.v12_allowed(q.uid,'matching'))
$$;

-- Resolve unfinished pre-V11.3 offers without giving their cron path a pilot bypass.
alter function app_private.friend_match_ready_legacy(uuid) rename to friend_match_ready_legacy_before_pilot;
create function app_private.friend_match_ready_legacy(mid uuid) returns void
language plpgsql set search_path='' as $$
begin
  if not app_private.mock() and exists(select 1 from app_private.friend_group_matches
    where id=mid and state='PROPOSED') then
    update app_private.friend_group_queue q set state='IDLE',match=null
      where q.match=mid and not app_private.v12_allowed(q.uid,'matching');
  end if;
  perform app_private.friend_match_ready_legacy_before_pilot(mid);
end $$;
revoke all on function app_private.friend_match_ready_legacy(uuid),
  app_private.friend_match_ready_legacy_before_pilot(uuid) from public,anon,authenticated;

alter function public.friend_group(text,jsonb) rename to friend_group_before_pilot;
create function public.friend_group(action text,body jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  if action in ('join','accept') then
    perform app_private.lock_state();
    if not app_private.v12_allowed(auth.uid(),'matching') then
      raise exception '현재 승인된 파일럿 참가자만 매칭에 참여할 수 있어요.';
    end if;
  end if;
  return public.friend_group_before_pilot(action,body);
end $$;

-- Open recruitment browsing and existing applications, withdrawal and reviews stay available.
alter function public.group_recruitment(text,jsonb) rename to group_recruitment_before_pilot;
create function public.group_recruitment(action text,body jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  if action='apply' or (action='settings' and body->>'status'='OPEN') then
    perform app_private.lock_state();
    if not app_private.v12_allowed(auth.uid(),'recruitment') then
      raise exception '현재 승인된 파일럿 참가자만 새 모집에 참여할 수 있어요.';
    end if;
  end if;
  return public.group_recruitment_before_pilot(action,body);
end $$;

revoke execute on function app_private.v12_admin(uuid),app_private.v12_member(uuid),
  app_private.v12_enabled(text),app_private.v12_allowed(uuid,text) from public,anon,authenticated;
revoke execute on function public.friend_group_before_pilot(text,jsonb),public.group_recruitment_before_pilot(text,jsonb),
  public.friend_group(text,jsonb),public.group_recruitment(text,jsonb),public.pilot_access(text,jsonb) from public,anon,authenticated;
grant execute on function public.friend_group(text,jsonb),public.group_recruitment(text,jsonb) to authenticated;
grant execute on function public.pilot_access(text,jsonb) to anon,authenticated;
