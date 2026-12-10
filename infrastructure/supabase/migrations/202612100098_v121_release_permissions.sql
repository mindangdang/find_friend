-- Browser clients can read only the application-owned Realtime invalidation surfaces.
revoke all privileges on public.chat_policy_revisions, public.meeting_revisions, public.messages
  from public, anon, authenticated;
grant select on public.chat_policy_revisions, public.meeting_revisions to authenticated;
grant select (id, group_id) on public.messages to authenticated;
-- Legacy profile existence lookups remain row-scoped. Signed-photo routes own the object path.
revoke select (photo_path) on public.profiles from authenticated;
alter publication supabase_realtime drop table public.messages;
alter publication supabase_realtime add table public.messages (id, group_id);
-- Postgres Changes does not apply RLS to DELETE events. These feeds only need invalidation from writes.
alter publication supabase_realtime set (publish='insert,update');

-- Refuse incidental API grants on future migration-owned objects.
alter default privileges in schema public revoke all on tables from public, anon, authenticated;
alter default privileges in schema public revoke all on sequences from public, anon, authenticated;
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;
alter default privileges revoke execute on functions from public;

revoke all privileges on schema app_private from public, anon, authenticated, service_role;
revoke all privileges on all tables in schema app_private from public, anon, authenticated, service_role;
revoke all privileges on all sequences in schema app_private from public, anon, authenticated, service_role;
revoke execute on all functions in schema app_private from public, anon, authenticated, service_role;
alter table app_private.admins enable row level security;
alter table app_private.program_exchange_plans enable row level security;
alter table app_private.rate_limits enable row level security;
alter table app_private.route_leases enable row level security;
alter table app_private.runtime enable row level security;

-- These functions remain reachable only through the current pilot-checked wrappers.
revoke execute on function public.friend_group_before_pilot(text,jsonb),
  public.group_recruitment_before_pilot(text,jsonb) from public, anon, authenticated, service_role;

create function app_private.operator_assurance(uid uuid) returns boolean
language sql stable set search_path='' as $$
  select coalesce(app_private.mock() or (
    uid=auth.uid() and auth.jwt()->>'aal'='aal2'
    and auth.jwt()->>'is_anonymous' is distinct from 'true'
  ),false)
$$;

create function app_private.platform_operator(uid uuid) returns boolean
language sql stable set search_path='' as $$
  select exists(
    select 1 from app_private.admins a join auth.users u on u.id=a.user_id
    left join public.private_user_data p on p.user_id=a.user_id
    where a.user_id=uid and u.deleted_at is null and not coalesce(u.is_anonymous,false)
      and (u.banned_until is null or u.banned_until<=statement_timestamp())
      and coalesce(p.status,'PENDING') not in ('RESTRICTED','DELETION_REQUESTED')
  )
$$;

create or replace function app_private.is_admin(uid uuid) returns boolean
language sql stable set search_path='' as $$
  select app_private.platform_operator(uid) and app_private.operator_assurance(uid)
$$;

create or replace function app_private.can_operate_content(uid uuid) returns boolean
language sql stable set search_path='' as $$
  select app_private.active(uid) and (app_private.is_admin(uid)
    or (app_private.operator_assurance(uid)
      and exists(select 1 from app_private.content_operators where user_id=uid)))
$$;

create or replace function app_private.v82_partner_role(who uuid,pid uuid) returns text
language sql stable set search_path='' as $$
  select case when not coalesce(app_private.active(who),false) then null
    when pid is null and app_private.is_admin(who) then 'PLATFORM'
    else (select case when app_private.is_admin(who) then 'PLATFORM'
        when p.status='APPROVED' and app_private.operator_assurance(who) then m.role end
      from app_private.v82_partners p left join app_private.v82_partner_members m on m.partner=p.id and m.uid=who
      where p.id=pid and (not p.fixture or app_private.mock())) end
$$;

create function app_private.audit_operator_membership() returns trigger
language plpgsql set search_path='' as $$
declare actor uuid := (select id from auth.users where id=auth.uid());
begin
  if tg_op='UPDATE' and old.user_id=new.user_id then return null; end if;
  if tg_op<>'INSERT' then
    perform app_private.event(actor,tg_table_name || '_revoked',old.user_id);
  end if;
  if tg_op<>'DELETE' then
    perform app_private.event(actor,tg_table_name || '_granted',new.user_id);
  end if;
  return null;
end $$;
create trigger audit_admin_membership after insert or update or delete on app_private.admins
  for each row execute function app_private.audit_operator_membership();
create trigger audit_content_membership after insert or update or delete on app_private.content_operators
  for each row execute function app_private.audit_operator_membership();

-- A role flag makes the MFA screen discoverable. Privileged RPCs require the current session's assurance.
create or replace function app_private.self(uid uuid) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('id',uid,'now',app_private.clock(),'active',app_private.active(uid),
    'status',coalesce(u.status,'PENDING'),'socialMode',u.social_mode,'acceptingInvites',coalesce(u.accepting_invites,true),
    'terms',u.terms_at is not null,'identity',u.identity_at is not null,'face',u.face_at is not null,
    'age',app_private.age(uid),'admin',app_private.platform_operator(uid),'notificationsEnabled',coalesce(u.notifications_enabled,true),
    'contentOperator',app_private.active(uid) and exists(select 1 from app_private.content_operators where user_id=uid),
    'supplierOperator',app_private.active(uid) and exists(
      select 1 from app_private.v82_partner_members m join app_private.v82_partners s on s.id=m.partner
      where m.uid=uid and s.status='APPROVED' and (not s.fixture or app_private.mock())
    ),
    'nickname',p.nickname,'gender',p.gender,'photo',coalesce(p.photo_path,
      (select f.photo_path from public.face_verifications f where f.user_id=uid order by id desc limit 1)),
    'bio',p.bio,'region',l.region,'interests',coalesce(
      (select jsonb_agg(interest_id order by interest_id) from public.user_interests where user_id=uid),'[]'::jsonb))
  from (select uid as user_id) s left join public.private_user_data u using(user_id)
  left join public.profiles p using(user_id) left join public.user_locations l using(user_id)
$$;
create or replace function public.pilot_face_preview_for(actor uuid, target uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare path text;
begin
  -- The Edge Function verifies the signed access token and AAL2 before invoking this service-only RPC.
  if not app_private.platform_operator(actor) or actor=target or not app_private.v12_enabled('face') or app_private.mock()
    then raise exception '얼굴 확인 운영 권한이 필요해요.'; end if;
  perform app_private.limit_action(actor,'pilot_face_preview',20);
  select f.photo into path from app_private.v12_face_submissions f join public.private_user_data u on u.user_id=f.uid
    where f.uid=target and f.state='PENDING' and u.status in ('PENDING','ACTIVE');
  if path is null then raise exception '검토할 사진이 없어요.'; end if;
  perform app_private.event(actor,'pilot_face_previewed',target);
  return jsonb_build_object('photo',path);
end $$;
