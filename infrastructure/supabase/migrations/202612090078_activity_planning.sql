-- Older programs keep an unknown cost note until the supplier explicitly updates it.
alter table app_private.experience_cohorts add column additional_costs text
  check (char_length(additional_costs) between 2 and 180);

-- Add public scheduling facts and new Seoul afternoon availability without changing existing wishes.
alter table app_private.experience_wish_conditions
  drop constraint experience_wish_conditions_slot_check,
  add constraint experience_wish_conditions_slot_check
    check (slot in ('ANY','WEEKEND','WEEKEND_AM','WEEKEND_PM','WEEKDAY_PM','WEEKDAY_AM','WEEKDAY_LUNCH','WEEKDAY_AFTERNOON'));

create or replace function app_private.demand_matches_slot(slot text, starts_at timestamptz) returns boolean
language sql immutable set search_path='' as $$
  select case slot when 'ANY' then true
    when 'WEEKEND' then weekday>=6 when 'WEEKEND_AM' then weekday>=6 and local_hour<12
    when 'WEEKEND_PM' then weekday>=6 and local_hour>=12
    when 'WEEKDAY_AM' then weekday<6 and local_hour>=6 and local_hour<11
    when 'WEEKDAY_LUNCH' then weekday<6 and local_hour>=11 and local_hour<14
    when 'WEEKDAY_AFTERNOON' then weekday<6 and local_hour>=14 and local_hour<18
    when 'WEEKDAY_PM' then weekday<6 and local_hour>=18 else false end
  from (select extract(isodow from starts_at at time zone 'Asia/Seoul') as weekday,
    extract(hour from starts_at at time zone 'Asia/Seoul') as local_hour) local_time
$$;

-- Keep the existing opt-in, active-user, operator, fixture and small-sample boundaries.
create or replace function public.activity_demand(action text, body jsonb default '{}') returns jsonb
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
        select * from (values ('WEEKEND_AM'),('WEEKEND_PM'),('WEEKDAY_PM'),
          ('WEEKDAY_AM'),('WEEKDAY_LUNCH'),('WEEKDAY_AFTERNOON')) slots(slot)
      ), matching as (
        select w.activity,o.slot,w.uid,min(w.budget) budget,bool_or(w.beginner) beginner
        from app_private.experience_wish_conditions w cross join opportunities o
        where w.expires_at>now_at and app_private.active(w.uid)
          and app_private.demand_matches_area(w.region,provider.region,w.nearby)
          and (w.slot=o.slot or w.slot='ANY' and o.slot in ('WEEKEND_AM','WEEKEND_PM','WEEKDAY_PM')
            or w.slot='WEEKEND' and o.slot in ('WEEKEND_AM','WEEKEND_PM'))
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

create or replace function app_private.experience_card(c app_private.experience_cohorts) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('id',c.id,'kind',c.kind,'status',c.status,'activity',p.activity,'title',p.title,
    'format',coalesce(c.format,case when c.source is null then 'TRIAL' else 'FOLLOWUP' end),
    'admission',app_private.v82_admission(c),'partnerName',(select name from app_private.v82_partners where id=p.partner),
    'partnerId',case when app_private.v82_partner_public(p.partner) then p.partner end,
    'partnerKind',case when app_private.v82_partner_public(p.partner) then (select kind from app_private.v82_partners where id=p.partner) end,
    'region',p.region,'beginner', btrim(p.difficulty) ~ '^(입문|기초|초보|초급|초보자 환영|누구나)( 활동| 반)?$','price',c.price,'fixture',p.fixture,'opensAt',c.opens_at,'closesAt',c.closes_at,
    'startsAt',schedule.first_start,'nextStartsAt',upcoming.starts_at,'nextEndsAt',upcoming.ends_at,
    'sessionCount',schedule.sessions,'additionalCosts',c.additional_costs,
    'available',app_private.v82_partner_public(p.partner) and c.status='RECRUITING' and app_private.clock()>=c.opens_at and app_private.clock()<c.closes_at
      and c.capacity>(select count(*) from app_private.experience_members m where m.cohort=c.id
        and app_private.experience_state(m) in ('CONFIRMED','PAYMENT_PENDING','OFFERED','WAITING_TERMS')))
  from app_private.experience_programs p
  cross join lateral (
    select min(s.starts_at) first_start,count(*)::int sessions from app_private.experience_sessions s where s.cohort=c.id
  ) schedule
  left join lateral (
    select s.starts_at,s.ends_at from app_private.experience_sessions s
    where s.cohort=c.id and s.starts_at>=app_private.clock()
    order by s.starts_at,s.id limit 1
  ) upcoming on true
  where p.id=c.program
$$;

-- Compare an eligible friend's activities only against completed sessions both users opted to share.
create or replace function app_private.joint_program_recommendations(who uuid, peer uuid, body jsonb) returns jsonb
language sql stable set search_path='' as $$
  with criteria as (
    select (body->>'budget')::int budget, (body->>'from')::timestamptz earliest, (body->>'to')::timestamptz latest,
      nullif(app_private.intent_normalize(coalesce(body->>'region','')),'') region
  ), together as materialized (
    select distinct p.activity
    from app_private.experience_attendance a
    join app_private.experience_attendance b on a.session=b.session and b.uid=peer and b.source='HOST'
    join app_private.experience_sessions s on s.id=a.session
    join app_private.experience_cohorts c on c.id=s.cohort
    join app_private.experience_programs p on p.id=c.program
    where body->>'scope'='friends' and body->>'preferNew'='true'
      and a.uid=who and a.source='HOST' and app_private.v82_people_scope(who,peer,'friends',null)
      and app_private.experience_shared(s.id,who,peer)
      and app_private.recall_allowed(s.id,who,peer) and app_private.recall_allowed(s.id,peer,who)
  ), candidates as materialized (
    select c.id, c, p.venue, p.region, p.activity, p.title, p.id as program_id
    from app_private.experience_cohorts c join app_private.experience_programs p on p.id=c.program cross join criteria f
    where (body->>'cohort' is null or c.id=(body->>'cohort')::uuid)
      and c.source is null and c.status='RECRUITING' and c.opens_at<=app_private.clock() and c.closes_at>app_private.clock()
      and (body->>'activity' is null or body->>'activity'=p.activity)
      and (f.budget is null or c.price<=f.budget)
      and (f.region is null or app_private.intent_normalize(p.region)=f.region)
      and not exists(select 1 from app_private.experience_sessions s where s.cohort=c.id
        and ((f.earliest is not null and s.starts_at<f.earliest) or (f.latest is not null and s.ends_at>f.latest)))
    order by c.closes_at,c.id limit 250
  ), eligible as materialized (
    select t.*, (select min(s.starts_at) from app_private.experience_sessions s where s.cohort=t.id) starts_at,
      coalesce(pref.me,false) my_interest, coalesce(pref.them,false) peer_interest,
      (.25*case when f.earliest is not null and f.latest is not null then 1 else 0.5 end
        +.20*case when f.region is not null then 1 else 0.5 end
        +.15*case when (t.c).price=0 or f.budget is not null then 1 else 0.5 end) / 2 constraint_score
      , current_recipient.confirmed recipient_registered
    from candidates t cross join criteria f
    cross join lateral (select app_private.activity_joint_recipient(t.c,who,peer,
      body->>'scope',(body->>'scopeId')::uuid) confirmed) current_recipient
    join app_private.intent_activities a on a.id=t.activity and a.active
    cross join lateral (
      select bool_or(u.user_id=who) me,bool_or(u.user_id=peer) them
      from public.user_interests u join public.interests i on i.id=u.interest_id
      where u.user_id in (who,peer) and (i.id=t.activity or i.label=a.label or exists(
        select 1 from app_private.intent_activity_aliases x where x.activity_id=a.id and x.label=i.label and x.active and x.listed))
    ) pref
    where app_private.joint_program_open(t.c) and app_private.joint_open_seats(t.c)>=(case when current_recipient.confirmed then 1 else 2 end)
      and not exists(select 1 from app_private.experience_sessions s where s.cohort=t.id
        and app_private.v7_conflict(who,s.starts_at,s.ends_at,t.id))
      and not exists(select 1 from app_private.experience_members m where m.cohort=t.id
        and (m.uid=who or (m.uid=peer and not current_recipient.confirmed))
        and app_private.experience_state(m) in ('CONFIRMED','WAITING_TERMS','PAYMENT_PENDING','APPROVAL_PENDING','OFFERED'))
  ), ranked as (
    select *, exists(select 1 from together) and not exists(select 1 from together where activity=e.activity) different,
      constraint_score + .6*least(.40*my_interest::int,.40*peer_interest::int)
      + .4*(.40*my_interest::int+.40*peer_interest::int)/2 score
    from eligible e order by different desc,score desc,starts_at,id limit 12
  )
  select coalesce(jsonb_agg(jsonb_build_object('program',app_private.experience_card(c),'venue',venue,'version',(c).version,
    'recipientRegistered',recipient_registered,
    'reason',case when recipient_registered then '상대는 이 일정의 참가를 이미 확정했어요.'
      when different then '함께 공개한 참석 기록에 없는 종류의 활동이에요.' when my_interest and peer_interest then '공통 관심사와 맞는 프로그램이에요.'
      else '현재 두 자리가 있는 공개 프로그램이에요. 상대와 일정 및 비용을 확인해 주세요.' end)
    order by different desc,score desc,starts_at,id),'[]') from ranked
$$;

-- Apply operator permissions and version checks before writing the note in the same transaction.
create or replace function public.experience_command(action text,body jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare who uuid:=auth.uid(); result jsonb; costs text;
begin
  if who is null or app_private.active(who) is distinct from true then raise exception '가입 및 인증을 완료해 주세요.'; end if;
  if action is null or length(action)>40 or length(body::text)>9000 or jsonb_typeof(body)<>'object'
    then raise exception '요청을 확인해 주세요.'; end if;
  perform app_private.lock_state();
  perform app_private.limit_action(who,'experience_command',75);
  if left(action,4)='ops_' then
    if action in ('ops_create','ops_update') and body ? 'additionalCosts' then
      if jsonb_typeof(body->'additionalCosts') not in ('string','null') then raise exception '별도 비용 안내를 확인해 주세요.'; end if;
      costs:=nullif(btrim(body->>'additionalCosts'),'');
      if costs is not null and char_length(costs) not between 2 and 180 then raise exception '별도 비용 안내는 2~180자로 적어 주세요.'; end if;
      result:=app_private.experience_operations(action,body,who);
      update app_private.experience_cohorts set additional_costs=costs where id=(result->>'id')::uuid;
      return result||jsonb_build_object('additionalCosts',costs);
    end if;
    return app_private.experience_operations(action,body,who);
  end if;
  return app_private.experience_participation(action,body,who);
end $$;
