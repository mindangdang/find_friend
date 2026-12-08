-- Report broad proportions only for context-specific opt-ins, with the same minimums as V8.2.
create function app_private.composition_ranges(groups jsonb) returns jsonb
language sql immutable set search_path='' as $$
  with counts as (
    select item->>'label' label,(item->>'count')::int n from jsonb_array_elements(groups) item
  )
  select case when sum(n)>=8 and min(n)>=3 then jsonb_agg(label||' '||
    case when n*4<total then '25% 미만' when n*2<total then '25–50%'
         when n*4<total*3 then '50–75%' else '75% 이상' end order by n desc,label) end
  from (select *,sum(n) over() total from counts) ranked
$$;
revoke all on function app_private.composition_ranges(jsonb) from public,anon,authenticated;

create or replace function app_private.v82_program_summary(c app_private.experience_cohorts) returns jsonb
language sql stable set search_path='' as $$
  with confirmed as materialized (
    select m.uid from app_private.experience_members m where m.cohort=c.id and m.state='CONFIRMED'
      and m.agreed=c.version and app_private.active(m.uid)
  ), current_members as materialized (
    select uid from confirmed where c.status in ('RECRUITING','CLOSED')
  ), attendance as materialized (
    select a.uid,a.source,s.ends_at from app_private.experience_attendance a
    join app_private.experience_sessions s on s.id=a.session
    where s.cohort=c.id and s.ends_at<=app_private.clock() and c.status not in ('CANCELLED','DRAFT')
  ), composition as (
    select case when v.aggregate_age then app_private.age(m.uid)/10*10 end age_band,
      case when v.aggregate_gender and p.gender<>'미공개' then p.gender end gender
    from current_members m join public.profiles p on p.user_id=m.uid
    join app_private.v82_preferences v on v.uid=m.uid
    join app_private.experience_members r on r.cohort=c.id and r.uid=m.uid
      and r.preview and c.experiment<>'A'
    join app_private.discovery_preview_consent d on (d.scope,d.context_id,d.uid)=('program',c.id,m.uid)
  ), age_counts as (
    select jsonb_agg(jsonb_build_object('label',age_band||'대','count',total)) value
    from (select age_band,count(*) total from composition where age_band is not null group by age_band) g
  ), gender_counts as (
    select jsonb_agg(jsonb_build_object('label',gender,'count',total)) value
    from (select gender,count(*) total from composition where gender is not null group by gender) g
  )
  select jsonb_build_object('currentMembers',(select count(*) from current_members),
    'applicants',(select count(*) from app_private.experience_members m where m.cohort=c.id
      and m.agreed=c.version and app_private.experience_state(m) in ('APPROVAL_PENDING','WAITING_TERMS','PAYMENT_PENDING')),
    'confirmed',(select count(*) from confirmed),
    'attended',(select count(distinct uid) from attendance where source='HOST'),
    'active30',(select count(distinct a.uid) from attendance a join current_members m using(uid)
      where a.source='HOST' and a.ends_at>app_private.clock()-interval '30 days'),
    'ageBands',app_private.v82_composition(a.value),
    'genders',app_private.v82_composition(g.value),
    'ageDistribution',app_private.composition_ranges(a.value),
    'genderDistribution',app_private.composition_ranges(g.value))
  from age_counts a cross join gender_counts g
$$;

create or replace function public.community_activity_summary(group_id uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  with current_members as materialized (
    select m.user_id from public.group_members m where m.group_id=$1 and m.left_at is null and app_private.active(m.user_id)
  ), composition as (
    select case when v.aggregate_age then app_private.age(m.user_id)/10*10 end age_band,
      case when v.aggregate_gender and p.gender<>'미공개' then p.gender end gender
    from current_members m join public.profiles p on p.user_id=m.user_id
    join app_private.v82_preferences v on v.uid=m.user_id
    join app_private.discovery_preview_consent d on (d.scope,d.context_id,d.uid)=('community',$1,m.user_id)
    where app_private.community_preview_open($1)
  ), bookings as materialized (
    select t.user_id,m.starts_at,k.status='CHECKED_IN' and t.state='CHECKED_IN' attended
    from public.meetings m join public.meeting_participants t on t.meeting_id=m.id and t.version=m.version
    join public.deposits d on (d.meeting_id,d.version,d.user_id)=(t.meeting_id,t.version,t.user_id)
    left join public.meeting_checkins k on (k.meeting_id,k.version,k.user_id)=(t.meeting_id,t.version,t.user_id)
    where m.group_id=$1 and m.status in ('VERIFIED','CLOSED') and m.closed_at<=app_private.clock()
      and t.state in ('CHECKED_IN','NO_SHOW') and t.state<>'REVIEW'
      and exists(select 1 from public.payment_transactions p where p.deposit_id=d.id and p.kind='PAY' and p.status='SUCCEEDED')
  )
  select jsonb_build_object('currentMembers',(select count(*) from current_members),
    'active30',(select count(distinct b.user_id) from bookings b join current_members m using(user_id)
      where b.attended and b.starts_at>app_private.clock()-interval '30 days'),
    'endedBookings',(select count(*) from bookings),
    'attendedBookings',(select count(*) from bookings where attended),
    'ageDistribution',(select app_private.composition_ranges(jsonb_agg(jsonb_build_object('label',age_band||'대','count',total)))
      from (select age_band,count(*) total from composition where age_band is not null group by age_band) g),
    'genderDistribution',(select app_private.composition_ranges(jsonb_agg(jsonb_build_object('label',gender,'count',total)))
      from (select gender,count(*) total from composition where gender is not null group by gender) g))
  where app_private.active(auth.uid()) and (app_private.member(auth.uid(),$1) or
    (app_private.community_preview_open($1) and
      app_private.recruitment_viewer_state($1,auth.uid(),null,null,false,false,true)='eligible'))
$$;
