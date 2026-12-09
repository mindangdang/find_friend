-- Informational operating plan, separate from versioned enrollment and payments.
create table app_private.program_exchange_plans (
  cohort uuid primary key references app_private.experience_cohorts(id) on delete cascade,
  multiple_groups boolean not null,
  methods text[] not null check (cardinality(methods)<=4 and methods <@ array['ALL','MIXED','ROTATION','OPEN']),
  together text not null check (length(together)<=180)
);
revoke all on app_private.program_exchange_plans from public,anon,authenticated;

create function public.program_exchange(action text,body jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare who uuid:=auth.uid(); cid uuid:=(body->>'id')::uuid;
  c app_private.experience_cohorts; role text; mock_fixture boolean; methods text[]; saved jsonb;
begin
  if jsonb_typeof(body) is distinct from 'object' or length(body::text)>500 or cid is null then
    raise exception '프로그램 교류 안내를 확인해 주세요.'; end if;
  select * into c from app_private.experience_cohorts where id=cid;
  if found then select app_private.v82_partner_role(who,p.partner),p.fixture into role,mock_fixture
    from app_private.experience_programs p where p.id=c.program; end if;
  if action='save' then
    if not app_private.active(who) or coalesce(role,'') not in ('PLATFORM','ADMIN','OPERATOR')
      or (mock_fixture and not app_private.mock()) or c.status not in ('DRAFT','RECRUITING','CLOSED') then
      raise exception '이 프로그램의 교류 안내를 수정할 권한이 필요해요.'; end if;
    if jsonb_typeof(body->'multipleGroups') is distinct from 'boolean'
      or jsonb_typeof(body->'methods') is distinct from 'array' or jsonb_array_length(body->'methods')>4
      or jsonb_typeof(body->'together') is distinct from 'string' then raise exception '교류 방식과 안내를 확인해 주세요.'; end if;
    methods:=array(select distinct value from jsonb_array_elements_text(body->'methods') order by value);
    if exists(select 1 from unnest(methods) m where m is null or m not in ('ALL','MIXED','ROTATION','OPEN'))
      or length(body->>'together')>180 then raise exception '교류 방식과 안내를 확인해 주세요.'; end if;
    insert into app_private.program_exchange_plans(cohort,multiple_groups,methods,together)
      values(cid,(body->>'multipleGroups')::boolean,methods,btrim(body->>'together'))
      on conflict(cohort) do update set (multiple_groups,methods,together)=(excluded.multiple_groups,excluded.methods,excluded.together);
  elsif action='read' then
    if mock_fixture is null or (mock_fixture and not app_private.mock()) or not coalesce(app_private.experience_public(c)
      or (app_private.active(who) and (role is not null or exists(select 1 from app_private.experience_members m
        where (m.cohort,m.uid)=(cid,who)))),false) then return null; end if;
  else raise exception '프로그램 교류 안내를 확인해 주세요.';
  end if;
  select jsonb_build_object('multipleGroups',p.multiple_groups,'methods',p.methods,'together',p.together) into saved
    from app_private.program_exchange_plans p where p.cohort=cid;
  return saved;
end $$;
revoke all on function public.program_exchange(text,jsonb) from public,anon,authenticated;
grant execute on function public.program_exchange(text,jsonb) to anon,authenticated;
