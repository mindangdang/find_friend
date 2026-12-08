-- Public catalogue metadata uses the existing partner and program visibility guards.
create or replace function app_private.experience_card(c app_private.experience_cohorts) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('id',c.id,'kind',c.kind,'status',c.status,'activity',p.activity,'title',p.title,
    'format',coalesce(c.format,case when c.source is null then 'TRIAL' else 'FOLLOWUP' end),
    'admission',app_private.v82_admission(c),'partnerName',(select name from app_private.v82_partners where id=p.partner),
    'partnerId',case when app_private.v82_partner_public(p.partner) then p.partner end,
    'partnerKind',case when app_private.v82_partner_public(p.partner) then (select kind from app_private.v82_partners where id=p.partner) end,
    'region',p.region,'price',c.price,'fixture',p.fixture,'opensAt',c.opens_at,'closesAt',c.closes_at,
    'startsAt',(select min(starts_at) from app_private.experience_sessions where cohort=c.id),
    'nextStartsAt',(select min(starts_at) from app_private.experience_sessions
      where cohort=c.id and starts_at>=app_private.clock()),
    'available',app_private.v82_partner_public(p.partner) and c.status='RECRUITING' and app_private.clock()>=c.opens_at and app_private.clock()<c.closes_at
      and c.capacity>(select count(*) from app_private.experience_members m where m.cohort=c.id
        and app_private.experience_state(m) in ('CONFIRMED','PAYMENT_PENDING','OFFERED','WAITING_TERMS')))
  from app_private.experience_programs p where p.id=c.program
$$;

-- Give shared activity interests priority. A peer's private schedule and budget never enter this calculation.
create or replace function app_private.joint_program_recommendations(who uuid, peer uuid, body jsonb) returns jsonb
language sql stable set search_path='' as $$
  with criteria as (
    select (body->>'budget')::int budget, (body->>'from')::timestamptz earliest, (body->>'to')::timestamptz latest,
      nullif(app_private.intent_normalize(coalesce(body->>'region','')),'') region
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
    from candidates t cross join criteria f
    join app_private.intent_activities a on a.id=t.activity and a.active
    cross join lateral (
      select bool_or(u.user_id=who) me,bool_or(u.user_id=peer) them
      from public.user_interests u join public.interests i on i.id=u.interest_id
      where u.user_id in (who,peer) and (i.id=t.activity or i.label=a.label or exists(
        select 1 from app_private.intent_activity_aliases x where x.activity_id=a.id and x.label=i.label and x.active and x.listed))
    ) pref
    where app_private.joint_program_open(t.c) and app_private.joint_open_seats(t.c)>=2
      and not exists(select 1 from app_private.experience_sessions s where s.cohort=t.id
        and app_private.v7_conflict(who,s.starts_at,s.ends_at,t.id))
      and not exists(select 1 from app_private.experience_members m where m.cohort=t.id and m.uid=who
        and app_private.experience_state(m) in ('CONFIRMED','WAITING_TERMS','PAYMENT_PENDING','APPROVAL_PENDING','OFFERED'))
  ), ranked as (
    select *, constraint_score + .6*least(.40*my_interest::int,.40*peer_interest::int)
      + .4*(.40*my_interest::int+.40*peer_interest::int)/2 score
    from eligible order by score desc,starts_at,id limit 12
  )
  select coalesce(jsonb_agg(jsonb_build_object('program',app_private.experience_card(c),'venue',venue,'version',(c).version,
    'reason',case when my_interest and peer_interest then '공통 관심사와 맞는 프로그램이에요.' else '현재 두 자리가 있는 공개 프로그램이에요. 상대와 일정 및 비용을 확인해 주세요.' end)
    order by score desc,starts_at,id),'[]') from ranked
$$;
