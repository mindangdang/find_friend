-- Use the operator’s explicit difficulty when displaying the introductory label.
create or replace function app_private.experience_card(c app_private.experience_cohorts) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('id',c.id,'kind',c.kind,'status',c.status,'activity',p.activity,'title',p.title,
    'format',coalesce(c.format,case when c.source is null then 'TRIAL' else 'FOLLOWUP' end),
    'admission',app_private.v82_admission(c),'partnerName',(select name from app_private.v82_partners where id=p.partner),
    'partnerId',case when app_private.v82_partner_public(p.partner) then p.partner end,
    'partnerKind',case when app_private.v82_partner_public(p.partner) then (select kind from app_private.v82_partners where id=p.partner) end,
    'region',p.region,'beginner', btrim(p.difficulty) ~ '^(입문|기초|초보|초급|초보자 환영|누구나)( 활동| 반)?$','price',c.price,'fixture',p.fixture,'opensAt',c.opens_at,'closesAt',c.closes_at,
    'startsAt',(select min(starts_at) from app_private.experience_sessions where cohort=c.id),
    'nextStartsAt',(select min(starts_at) from app_private.experience_sessions
      where cohort=c.id and starts_at>=app_private.clock()),
    'available',app_private.v82_partner_public(p.partner) and c.status='RECRUITING' and app_private.clock()>=c.opens_at and app_private.clock()<c.closes_at
      and c.capacity>(select count(*) from app_private.experience_members m where m.cohort=c.id
        and app_private.experience_state(m) in ('CONFIRMED','PAYMENT_PENDING','OFFERED','WAITING_TERMS')))
  from app_private.experience_programs p where p.id=c.program
$$;

-- Only people already visible in this programme can contribute. Return an
-- aggregate rather than counts of a viewer's matches in small samples.
create or replace function public.activity_card_facts(ids uuid[]) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if coalesce(cardinality(ids),0)>60 then raise exception '활동을 60개까지 확인할 수 있어요.'; end if;
  return (
    with selected as materialized (
      select c entity,c.id,c.status,c.closes_at from app_private.experience_cohorts c where c.id=any(ids) and app_private.experience_public(c)
    ), mine as materialized (
      select interest_id from public.user_interests where user_id=auth.uid()
    ), candidates as materialized (
      select d.context_id,d.uid,
        coalesce(v.show_age and abs(app_private.age(d.uid)-app_private.age(auth.uid()))<=me.age_tolerance,false) as peer_age
      from selected c join app_private.discovery_preview_consent d on (d.scope,d.context_id)=('program',c.id)
      join public.private_user_data me on me.user_id=auth.uid()
      left join app_private.v82_preferences v on v.uid=d.uid
      where app_private.active(auth.uid()) and c.status='RECRUITING' and c.closes_at>app_private.clock()
        and app_private.v82_people_scope(auth.uid(),d.uid,'program',c.id)
    ), profiles as (
      select c.*,
        coalesce(i.common::numeric/nullif(i.total+(select count(*) from mine)-i.common,0),0) interest_fit
      from candidates c cross join lateral (
        select count(*) total,count(m.interest_id) common
        from public.user_interests u left join mine m using(interest_id)
        where u.user_id=c.uid
      ) i
    ), ranked as (
      select p.*,row_number() over(partition by context_id order by (.45*peer_age::int+.55*interest_fit) desc,uid) position
      from profiles p
    ), matches as (
      select context_id,bool_or(peer_age) peers,bool_or(interest_fit>0) common,
        case when count(*)>=3 then round(
          .5*avg((peer_age or interest_fit>0)::int)
          +.5*avg(.45*peer_age::int+.55*interest_fit) filter(where position<=3),2) end fit
      from ranked group by context_id
    ), distances as (
      select (item->>'id')::uuid id,(item->>'km')::numeric km
      from jsonb_array_elements(public.activity_list_context(ids,array[]::uuid[])) item
      where item->>'scope'='program' and item->>'mock'='false'
    )
    select coalesce(jsonb_agg(app_private.activity_facts(c.entity)||jsonb_build_object(
      'ageDistribution',app_private.v82_program_summary(c.entity)->'ageDistribution',
      'peerMatch',coalesce(m.peers,false),'commonMatch',coalesce(m.common,false),'peopleFit',m.fit,'venueKm',d.km)),'[]')
    from selected c left join matches m on m.context_id=c.id left join distances d on d.id=c.id
  );
end $$;
