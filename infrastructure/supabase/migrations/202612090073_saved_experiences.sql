alter table app_private.experience_programs
  add column repeat_root uuid references app_private.experience_programs on delete set null;
create index experience_repeat_root on app_private.experience_programs(repeat_root) where repeat_root is not null;

create table app_private.saved_experience (
  uid uuid references public.profiles on delete cascade,
  cohort uuid references app_private.experience_cohorts on delete cascade,
  notify boolean not null default false,
  saved_at timestamptz not null default now(),
  primary key(uid,cohort)
);
create index saved_experience_cohort on app_private.saved_experience(cohort) where notify;
alter table app_private.saved_experience enable row level security;
revoke all on app_private.saved_experience from public,anon,authenticated;

create function public.experience_follow(action text, body jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  who uuid:=auth.uid();
  cid uuid:=(body->>'id')::uuid;
  original app_private.experience_programs;
  created jsonb;
begin
  if not app_private.active(who) then raise exception '가입 및 인증을 완료해 주세요.'; end if;
  if jsonb_typeof(body) is distinct from 'object' or length(body::text)>12000
    then raise exception '요청 내용을 확인해 주세요.'; end if;

  if action='mine' then
    return (select coalesce(jsonb_agg(app_private.experience_card(c)||jsonb_build_object('notify',s.notify)
        order by s.saved_at desc,s.cohort),'[]')
      from app_private.saved_experience s join app_private.experience_cohorts c on c.id=s.cohort
      where s.uid=who and app_private.experience_public(c));
  end if;

  perform app_private.lock_state();
  perform app_private.limit_action(who,'experience_follow',30);
  if action='save' then
    if not exists(select 1 from app_private.experience_cohorts c where c.id=cid and app_private.experience_public(c))
      then raise exception '공개 활동만 저장할 수 있어요.'; end if;
    if not exists(select 1 from app_private.saved_experience s where (s.uid,s.cohort)=(who,cid))
      and (select count(*) from app_private.saved_experience s where s.uid=who)>=50
      then raise exception '활동은 50개까지 저장할 수 있어요.'; end if;
    insert into app_private.saved_experience(uid,cohort,notify) values(who,cid,coalesce((body->>'notify')::boolean,false))
      on conflict(uid,cohort) do update set notify=excluded.notify;
  elsif action='remove' then
    delete from app_private.saved_experience s where (s.uid,s.cohort)=(who,cid);
  elsif action='repeat' then
    select p.* into original from app_private.experience_programs p
      join app_private.experience_cohorts c on c.program=p.id where c.id=cid;
    if not found or coalesce(app_private.v82_partner_role(who,original.partner),'') not in ('PLATFORM','ADMIN','OPERATOR')
      or not app_private.v82_partner_public(original.partner) or original.fixture is distinct from app_private.mock()
      or original.activity is distinct from body->>'activity' or body->>'source' is not null
      then raise exception '같은 공급자의 같은 활동을 복제할 수 있어요.'; end if;
    created:=public.experience_command('ops_create', body||jsonb_build_object(
      'partner',original.partner,'fixture',original.fixture));
    update app_private.experience_programs p set repeat_root=coalesce(original.repeat_root,original.id)
      from app_private.experience_cohorts c where c.id=(created->>'id')::uuid and p.id=c.program;
    return created;
  else
    raise exception '저장한 활동 요청을 확인해 주세요.';
  end if;
  return 'true';
end $$;

revoke all on function public.experience_follow(text,jsonb) from public,anon;
grant execute on function public.experience_follow(text,jsonb) to authenticated;

create or replace function app_private.deliver_experience_wishes(target uuid default null) returns void
language plpgsql security definer set search_path='' as $$
declare queued record;
begin
  for queued in
    select q.cohort,c.program,c.price,c.status='RECRUITING' and c.closes_at>app_private.clock() enrollable
    from app_private.experience_wish_queue q join app_private.experience_cohorts c on c.id=q.cohort
    where (target is null or q.cohort=target) and (c.status<>'RECRUITING' or c.closes_at<=app_private.clock()
      or app_private.experience_public(c))
    order by c.opens_at,q.cohort limit 100 for update of q skip locked
  loop
    if queued.enrollable then
      insert into public.notifications(user_id,title,body,path,created_at)
      select distinct w.uid,'희망 활동의 새 일정이 열렸어요',p.title,'/experiences/'||queued.cohort,app_private.clock()
      from app_private.experience_programs p join app_private.experience_wishes w on w.activity=p.activity
      join public.private_user_data u on u.user_id=w.uid and u.notifications_enabled
      left join app_private.experience_wish_conditions f on (f.uid,f.activity,f.region)=(w.uid,w.activity,w.region)
      where p.id=queued.program and app_private.active(w.uid) and app_private.v82_partner_public(p.partner)
        and exists(select 1 from public.identity_verifications v where v.user_id=w.uid and (v.provider='mock')=p.fixture)
        and case when f.uid is null then app_private.demand_matches_area(w.region,p.region,false) else
          f.expires_at>app_private.clock() and queued.price<=f.budget and app_private.demand_matches_area(w.region,p.region,f.nearby)
          and (not f.beginner or p.difficulty ~ '입문|초보|처음|기초|누구나')
          and exists(select 1 from app_private.experience_sessions s where s.cohort=queued.cohort
            and s.starts_at>app_private.clock() and app_private.demand_matches_slot(f.slot,s.starts_at))
          and (f.frequency='ANY' or (f.frequency='RECURRING')=(select count(*)>1 from app_private.experience_sessions s
            where s.cohort=queued.cohort))
        end;
      insert into public.notifications(user_id,title,body,path,created_at)
      select distinct s.uid,'저장한 활동의 새 기수가 열렸어요',p.title,'/experiences/'||queued.cohort,app_private.clock()
      from app_private.experience_programs p
      join app_private.experience_programs old on coalesce(old.repeat_root,old.id)=coalesce(p.repeat_root,p.id)
      join app_private.experience_cohorts c on c.program=old.id and c.id<>queued.cohort
      join app_private.saved_experience s on s.cohort=c.id and s.notify
      join public.private_user_data u on u.user_id=s.uid and u.notifications_enabled
      where p.id=queued.program and app_private.active(s.uid)
        and exists(select 1 from public.identity_verifications v where v.user_id=s.uid and (v.provider='mock')=p.fixture)
        and not exists(select 1 from public.notifications n where n.user_id=s.uid and n.path='/experiences/'||queued.cohort
          and n.title in ('희망 활동의 새 일정이 열렸어요','저장한 활동의 새 기수가 열렸어요'));
    end if;
    delete from app_private.experience_wish_queue q where q.cohort=queued.cohort;
  end loop;
end $$;
