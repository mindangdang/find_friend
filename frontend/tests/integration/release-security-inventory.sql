-- Application ACLs and policy expressions only. Exclude platform schemas with unrelated internals.
select 'schema', nspname, nspowner::regrole, coalesce(nspacl::text,'(default)'),
  has_schema_privilege('anon',oid,'USAGE'),has_schema_privilege('authenticated',oid,'USAGE'),
  has_schema_privilege('service_role',oid,'USAGE')
from pg_namespace where nspname in ('public','app_private','storage','realtime','graphql_public') order by nspname;

select 'object', n.nspname||'.'||c.relname, c.relkind,c.relowner::regrole,c.relrowsecurity,c.relforcerowsecurity,
  coalesce(c.reloptions::text,''),coalesce(c.relacl::text,'(default)'),
  (select jsonb_object_agg(r, array(select op from unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) op
    where has_table_privilege(r,c.oid,op))) from unnest(array['anon','authenticated','service_role']) r)
from pg_class c join pg_namespace n on c.relnamespace=n.oid
where n.nspname in ('public','app_private','storage','realtime','graphql_public') and c.relkind in ('r','p','v','m','f')
order by n.nspname,c.relname;

select 'sequence',n.nspname||'.'||c.relname,c.relowner::regrole,coalesce(c.relacl::text,'(default)'),
  (select jsonb_object_agg(r,array(select op from unnest(array['USAGE','SELECT','UPDATE']) op
    where has_sequence_privilege(r,c.oid,op))) from unnest(array['anon','authenticated','service_role']) r)
from pg_class c join pg_namespace n on n.oid=c.relnamespace
where n.nspname in ('public','app_private','storage','realtime','graphql_public') and c.relkind='S'
order by 2;

select 'column',table_schema||'.'||table_name,column_name,grantee,privilege_type,is_grantable
from information_schema.column_privileges where table_schema in ('public','app_private','storage','realtime','graphql_public')
and grantee in ('anon','authenticated','service_role','PUBLIC') order by 2,3,4,5;

select 'policy',schemaname||'.'||tablename,policyname,permissive,roles,cmd,
  replace(coalesce(qual,''),chr(10),' '),replace(coalesce(with_check,''),chr(10),' ')
from pg_policies where schemaname in ('public','app_private','storage','realtime','graphql_public')
order by schemaname,tablename,policyname;

select 'function', n.nspname||'.'||p.proname||'('||pg_get_function_identity_arguments(p.oid)||')',
  p.proowner::regrole,p.prosecdef,coalesce(p.proconfig::text,'(default)'),coalesce(p.proacl::text,'(default)'),
  exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
    where a.grantee=0 and a.privilege_type='EXECUTE'),
  has_function_privilege('anon',p.oid,'EXECUTE'), has_function_privilege('authenticated',p.oid,'EXECUTE'),
  has_function_privilege('service_role',p.oid,'EXECUTE')
from pg_proc p join pg_namespace n on p.pronamespace=n.oid
where n.nspname in ('public','app_private','storage','realtime','graphql_public') order by n.nspname,p.proname,2;

select 'default', d.defaclrole::regrole,coalesce(n.nspname,''),d.defaclobjtype,d.defaclacl
from pg_default_acl d left join pg_namespace n on n.oid=d.defaclnamespace
where n.nspname in ('public','app_private','storage','realtime','graphql_public') or n.oid is null
order by 2,3,4;

select 'role', rolname,rolsuper,rolinherit,rolcanlogin,rolreplication,rolbypassrls from pg_roles
where rolname in ('anon','authenticated','service_role','authenticator','postgres','supabase_admin','supabase_auth_admin','supabase_storage_admin')
order by rolname;

select 'role_membership',member::regrole,roleid::regrole,admin_option,inherit_option,set_option from pg_auth_members
where member in ('anon'::regrole,'authenticated'::regrole,'service_role'::regrole,'authenticator'::regrole)
order by 2,3;

select 'publication',pubname,schemaname,tablename,attnames,rowfilter from pg_publication_tables order by 2,3,4;
select 'publication_actions',pubname,pubinsert,pubupdate,pubdelete,pubtruncate from pg_publication order by pubname;
