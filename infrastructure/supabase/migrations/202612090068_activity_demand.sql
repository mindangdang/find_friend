-- Add structured, expiring consent to existing wishes. Legacy wishes keep their alert behavior.
create table app_private.experience_wish_conditions (
  uid uuid not null,
  activity text not null,
  region text not null,
  slot text not null check(slot in ('ANY','WEEKEND','WEEKEND_AM','WEEKEND_PM','WEEKDAY_PM')),
  budget integer not null check(budget between 0 and 2000000),
  beginner boolean not null,
  frequency text not null check(frequency in ('ANY','ONCE','RECURRING')),
  nearby boolean not null,
  expires_at timestamptz not null,
  primary key(uid,activity,region),
  foreign key(uid,activity,region) references app_private.experience_wishes on delete cascade
);
create index experience_wish_demand on app_private.experience_wish_conditions(activity,expires_at);
alter table app_private.experience_wish_conditions enable row level security;
revoke all on app_private.experience_wish_conditions from public,anon,authenticated;

create function app_private.demand_area(region text) returns text
language sql immutable set search_path='' as $$
  select case split_part(btrim(region),' ',1)
    when '서울특별시' then '서울' when '경기도' then '경기' when '인천광역시' then '인천'
    when '부산광역시' then '부산' when '대전광역시' then '대전' when '대구광역시' then '대구'
    when '광주광역시' then '광주' when '울산광역시' then '울산'
    else case when split_part(btrim(region),' ',1) in (
      '강남구','강동구','강북구','관악구','광진구','구로구','금천구','노원구','도봉구','동대문구',
      '동작구','마포구','서대문구','서초구','성동구','성북구','송파구','양천구','영등포구','용산구','은평구','종로구','중랑구'
    ) then '서울' else lower(split_part(btrim(region),' ',1)) end end
$$;

create function app_private.demand_matches_area(requested text, supplied text, nearby boolean) returns boolean
language sql stable set search_path='' as $$
  select app_private.intent_normalize(requested)=app_private.intent_normalize(supplied)
    or (nearby and app_private.demand_area(requested)=app_private.demand_area(supplied))
$$;

create function app_private.demand_matches_slot(slot text, starts_at timestamptz) returns boolean
language sql immutable set search_path='' as $$
  select case slot when 'ANY' then true
    when 'WEEKEND' then weekday>=6 when 'WEEKEND_AM' then weekday>=6 and local_hour<12
    when 'WEEKEND_PM' then weekday>=6 and local_hour>=12
    when 'WEEKDAY_PM' then weekday<6 and local_hour>=18 else false end
  from (select extract(isodow from starts_at at time zone 'Asia/Seoul') as weekday,
    extract(hour from starts_at at time zone 'Asia/Seoul') as local_hour) local_time
$$;

create function public.activity_demand(action text, body jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  who uuid:=auth.uid(); aid text; area text; provider app_private.v82_partners;
  old_area text; now_at timestamptz:=app_private.clock();
begin
  if not app_private.active(who) then raise exception '가입 및 인증을 완료해 주세요.'; end if;
  if jsonb_typeof(body) is distinct from 'object' or length(body::text)>1200 then raise exception '희망 조건을 확인해 주세요.'; end if;
  perform app_private.lock_state();
  perform app_private.limit_action(who,'activity_demand',30);
  if action='provider' then
    select * into provider from app_private.v82_partners p where p.id=(body->>'partner')::uuid
      and p.status='APPROVED' and (not p.fixture or app_private.mock())
      and app_private.v82_partner_role(who,p.id) in ('ADMIN','OPERATOR','PLATFORM');
    if not found then raise exception '승인된 공급자 권한이 필요해요.'; end if;
    return (
      with opportunities as (
        select * from (values ('WEEKEND_AM'),('WEEKEND_PM'),('WEEKDAY_PM')) slots(slot)
      ), matching as (
        select w.activity,o.slot,w.uid,min(w.budget) budget,bool_or(w.beginner) beginner
        from app_private.experience_wish_conditions w cross join opportunities o
        where w.expires_at>now_at and app_private.active(w.uid)
          and app_private.demand_matches_area(w.region,provider.region,w.nearby)
          and (w.slot=o.slot or w.slot='ANY' or w.slot='WEEKEND' and o.slot in ('WEEKEND_AM','WEEKEND_PM'))
          and exists(select 1 from public.identity_verifications v where v.user_id=w.uid
            and (v.provider='mock')=provider.fixture)
        group by w.activity,o.slot,w.uid
      ), scoped as (
        select m.activity,m.slot,count(*) n,bool_and(m.beginner) beginner,
          floor(percentile_disc(0.5) within group(order by m.budget)/10000.0)::int*10000 budget_band
        from matching m group by m.activity,m.slot having count(*)>=5
        order by n desc,m.activity,m.slot limit 20
      )
      select coalesce(jsonb_agg(jsonb_build_object('activity',s.activity,'label',a.label,'slot',s.slot,
        'count',s.n,'beginner',s.beginner,'budgetFrom',s.budget_band) order by s.n desc,s.activity,s.slot),'[]')
      from scoped s join app_private.intent_activities a on a.id=s.activity and a.active
    );
  elsif action='mine' then
    return (select coalesce(jsonb_agg(jsonb_build_object('activity',w.activity,'label',a.label,'region',w.region,
      'slot',w.slot,'budget',w.budget,'beginner',w.beginner,'frequency',w.frequency,'nearby',w.nearby,'expiresAt',w.expires_at)
      order by w.expires_at desc,w.activity),'[]') from app_private.experience_wish_conditions w
      join app_private.intent_activities a on a.id=w.activity where w.uid=who and w.expires_at>now_at);
  end if;

  aid:=body->>'activity';
  area:=regexp_replace(btrim(body->>'region'),'[[:space:]]+',' ','g');
  if aid is null or area is null or length(area) not between 2 and 60 then
    raise exception '활동과 희망 생활권을 확인해 주세요.';
  end if;
  if action='withdraw' then
    delete from app_private.experience_wishes w where (w.uid,w.activity,w.region)=(who,aid,area)
      and exists(select 1 from app_private.experience_wish_conditions f where (f.uid,f.activity,f.region)=(w.uid,w.activity,w.region));
  elsif action='save' then
    if not exists(select 1 from app_private.intent_activities a where a.id=aid and a.active)
      or area !~ '^[가-힣A-Za-z ]+$'
      or jsonb_typeof(body->'beginner') is distinct from 'boolean'
      or jsonb_typeof(body->'nearby') is distinct from 'boolean' then
      raise exception '카탈로그 활동과 생활권을 확인해 주세요.';
    end if;
    select w.region into old_area from app_private.experience_wishes w where (w.uid,w.activity)=(who,aid)
      and app_private.intent_normalize(w.region)=app_private.intent_normalize(area) order by w.region limit 1;
    area:=coalesce(old_area,area);
    if old_area is null and (select count(*) from app_private.experience_wishes w where w.uid=who)>=20 then
      raise exception '희망 활동은 20개까지 저장할 수 있어요.';
    end if;
    insert into app_private.experience_wishes values(who,aid,area) on conflict do nothing;
    insert into app_private.experience_wish_conditions values(who,aid,area,body->>'slot',(body->>'budget')::int,
      (body->>'beginner')::boolean,body->>'frequency',(body->>'nearby')::boolean,now_at+interval '60 days')
      on conflict(uid,activity,region) do update set slot=excluded.slot,budget=excluded.budget,beginner=excluded.beginner,
        frequency=excluded.frequency,nearby=excluded.nearby,expires_at=excluded.expires_at;
  else raise exception '희망 활동 요청을 확인해 주세요.'; end if;
  return 'true';
end $$;
revoke all on function public.activity_demand(text,jsonb) from public,anon,authenticated;
grant execute on function public.activity_demand(text,jsonb) to authenticated;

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
    end if;
    delete from app_private.experience_wish_queue q where q.cohort=queued.cohort;
  end loop;
end $$;
