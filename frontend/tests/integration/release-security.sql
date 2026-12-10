begin;
do $$
begin
  assert app_private.mock() and exists(select 1 from app_private.local_fixture_authorization),
    'Permission checks require an isolated fixture database';
  assert not exists (select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname in ('public','app_private') and c.relkind in ('r','p') and not c.relrowsecurity),
    'Application table missing RLS';
  assert not exists (select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace
    cross join unnest(array['anon','authenticated']) as subject(role_name)
    cross join unnest(array['INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) as action(privilege)
    where n.nspname in ('public','app_private') and c.relkind in ('r','p','v','m','f')
      and has_table_privilege(role_name,c.oid,privilege)),
    'Browser has a direct application relation mutation grant';
  assert not exists (select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace
    cross join unnest(array['anon','authenticated']) as subject(role_name)
    where n.nspname in ('public','app_private') and c.relkind in ('r','p','v','m','f')
      and has_any_column_privilege(role_name,c.oid,'INSERT,UPDATE,REFERENCES')),
    'Browser has a direct application column mutation grant';
  assert not exists (select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname in ('public','app_private') and c.relkind in ('r','p','v','m','f')
      and (has_any_column_privilege('anon',c.oid,'SELECT') or
        (has_any_column_privilege('authenticated',c.oid,'SELECT') and not (
          n.nspname='public' and c.relname in ('messages','chat_policy_revisions','discovery_revisions','meeting_revisions','profiles')
        )))),
    'Browser can directly read a relation outside the permitted row-scoped surfaces';
  assert not exists (select 1 from pg_attribute where attrelid='public.profiles'::regclass
    and attnum>0 and not attisdropped and attname<>'user_id'
    and has_column_privilege('authenticated',attrelid,attnum,'SELECT')),
    'Legacy profile lookup must only expose the user ID allowed by RLS';
  assert not exists (select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.prosecdef and
      (p.proowner<>'postgres'::regrole or not coalesce('search_path=""'=any(p.proconfig),false))),
    'Exposed SECURITY DEFINER owner or search_path changed';
  assert not exists (select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) acl
    where n.nspname in ('public','app_private') and acl.grantee=0 and acl.privilege_type='EXECUTE'),
    'Application function executable by PUBLIC';
  assert not exists (select 1 from unnest(array['anon','authenticated','service_role']) as role_name
    where has_schema_privilege(role_name,'app_private','USAGE') or has_schema_privilege(role_name,'app_private','CREATE')),
    'API role can use the application private schema';
  assert not exists (select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='app_private' and (has_function_privilege('anon',p.oid,'EXECUTE')
      or has_function_privilege('authenticated',p.oid,'EXECUTE'))),
    'Browser has a direct private function grant';
  assert not exists (select 1 from unnest(array['anon','authenticated']) as role_name
    cross join unnest(array['public.friend_group_before_pilot(text,jsonb)',
      'public.group_recruitment_before_pilot(text,jsonb)','public.pilot_face_preview_for(uuid,uuid)',
      'public.pilot_identity(uuid,text,uuid,jsonb)']) as routine
    where has_function_privilege(role_name,routine,'EXECUTE')),
    'Browser has a direct grant to an internal or legacy RPC';
  assert array(select tablename from pg_publication_tables
    where pubname='supabase_realtime' and schemaname='public' order by tablename)
    =array['chat_policy_revisions','discovery_revisions','meeting_revisions','messages']::name[],
    'Application Realtime publication changed';
  assert (select attnames from pg_publication_tables
    where pubname='supabase_realtime' and schemaname='public' and tablename='messages')=array['id','group_id']::name[],
    'Chat publication should include only invalidation keys';
  assert (select pubinsert and pubupdate and not pubdelete and not pubtruncate from pg_publication
    where pubname='supabase_realtime'), 'Application Realtime must emit only inserts and updates';
  assert has_column_privilege('authenticated','public.messages','id','SELECT')
    and has_column_privilege('authenticated','public.messages','group_id','SELECT')
    and not has_column_privilege('authenticated','public.messages','body','SELECT'),
    'Chat client should only have the Realtime invalidation keys';
  assert not exists(select 1 from storage.buckets where id in ('profile-photos','memory-photos') and public),
    'Photo storage must remain private';
end $$;

update app_private.runtime set environment='staging',mock=false,test_now=null;
insert into auth.users(id,aud,role) values
  ('61000000-0000-4000-8000-000000000001','authenticated','authenticated'),
  ('61000000-0000-4000-8000-000000000002','authenticated','authenticated');
insert into public.private_user_data(user_id) values
  ('61000000-0000-4000-8000-000000000001'),
  ('61000000-0000-4000-8000-000000000002');
insert into app_private.admins(user_id) values ('61000000-0000-4000-8000-000000000001');
update public.private_user_data set status='ACTIVE',birth_date='1990-01-01',
  terms_at=transaction_timestamp(),identity_at=transaction_timestamp(),face_at=transaction_timestamp()
where user_id='61000000-0000-4000-8000-000000000002';
insert into public.profiles(user_id,nickname,gender,photo_path,bio,region) values
  ('61000000-0000-4000-8000-000000000002','테스트 운영자','미공개','permission-check.webp','','서울');
insert into public.identity_verifications(user_id,provider,reference,verified_at) values
  ('61000000-0000-4000-8000-000000000002','portone_v2','permission-check',transaction_timestamp());
insert into public.face_verifications(user_id,provider,reference,verified_at,photo_path) values
  ('61000000-0000-4000-8000-000000000002','operator_review','permission-check',transaction_timestamp(),'permission-check.webp');
insert into app_private.content_operators(user_id) values ('61000000-0000-4000-8000-000000000002');
insert into app_private.v82_partners(id,kind,status,name,region,introduction,contact) values
  ('61000000-0000-4000-8000-000000000011','HOST','APPROVED','테스트 공급자','서울','권한 검사 공급자','permission@example.test'),
  ('61000000-0000-4000-8000-000000000012','HOST','APPROVED','다른 공급자','서울','권한 검사 공급자','permission2@example.test');
insert into app_private.v82_partner_members(partner,uid,role) values
  ('61000000-0000-4000-8000-000000000011','61000000-0000-4000-8000-000000000002','OPERATOR');
insert into public.chat_policy_revisions(viewer)
  select id from auth.users where id in ('61000000-0000-4000-8000-000000000001','61000000-0000-4000-8000-000000000002')
  on conflict(viewer) do nothing;

set local role anon;
do $$begin
  assert public.experience_query('catalog') is not null, 'Guest catalog access regressed';
  assert not (public.pilot_access('status')->>'matching')::boolean, 'Unexpected public matching eligibility';
  assert not has_table_privilege(current_user,'public.chat_policy_revisions','SELECT'), 'Guest can read chat revisions';
end$$;

set local role authenticated;
set local request.jwt.claims='{"sub":"61000000-0000-4000-8000-000000000001","aal":"aal1"}';
do $$begin
  assert (public.app_query('self')->>'admin')::boolean, 'Platform operator needs access to the MFA screen';
  assert array(select viewer from public.chat_policy_revisions)=array['61000000-0000-4000-8000-000000000001']::uuid[],
    'Realtime revisions must be isolated by identity';
  assert not has_table_privilege(current_user,'public.private_user_data','SELECT'),
    'Browser has direct access to private profile data';
end$$;
reset role;
do $$begin
  assert not app_private.is_admin('61000000-0000-4000-8000-000000000001'), 'Platform privileges require AAL2';
end$$;

set local request.jwt.claims='{"sub":"61000000-0000-4000-8000-000000000002","aal":"aal1"}';
set local role authenticated;
do $$begin
  assert (public.app_query('self')->>'contentOperator')::boolean
    and (public.app_query('self')->>'supplierOperator')::boolean, 'Scoped operators need access to the MFA screen';
  assert not (public.content_operation('access')->>'allowed')::boolean, 'Content operator privileges require AAL2';
end$$;
reset role;
do $$begin
  assert app_private.v82_partner_role('61000000-0000-4000-8000-000000000002',
    '61000000-0000-4000-8000-000000000011') is null, 'Supplier operator privileges require AAL2';
end$$;
set local request.jwt.claims='{"sub":"61000000-0000-4000-8000-000000000002","aal":"aal2"}';
do $$begin
  assert app_private.can_operate_content('61000000-0000-4000-8000-000000000002'), 'AAL2 content operator denied';
  assert app_private.v82_partner_role('61000000-0000-4000-8000-000000000002',
    '61000000-0000-4000-8000-000000000011') is not distinct from 'OPERATOR', 'AAL2 supplier operator denied';
  assert app_private.v82_partner_role('61000000-0000-4000-8000-000000000002',
    '61000000-0000-4000-8000-000000000012') is null, 'Supplier operator crossed supplier scope';
  assert not app_private.is_admin('61000000-0000-4000-8000-000000000002'), 'Scoped operator gained platform privileges';
end$$;

set local request.jwt.claims='{"sub":"61000000-0000-4000-8000-000000000001","aal":"aal2"}';
do $$begin
  assert app_private.is_admin('61000000-0000-4000-8000-000000000001'), 'AAL2 platform operator denied';
  assert not app_private.is_admin('61000000-0000-4000-8000-000000000002'), 'Participant received platform privileges';
end$$;
update public.private_user_data set status='RESTRICTED' where user_id='61000000-0000-4000-8000-000000000001';
do $$begin
  assert not app_private.is_admin('61000000-0000-4000-8000-000000000001'), 'Restricted platform privileges persisted';
  assert exists(select 1 from public.audit_logs where event='admins_granted'
    and entity='61000000-0000-4000-8000-000000000001'), 'Platform grant was not audited';
end$$;

rollback;
