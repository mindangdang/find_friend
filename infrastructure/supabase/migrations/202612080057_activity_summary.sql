-- Activity uses verified attendance. Historic bookings without attributable confirmation are omitted.
create or replace function public.experience_summary(cohort_id uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select app_private.v82_program_summary(c)||counts.summary
  from app_private.experience_cohorts c
  cross join lateral (
    select jsonb_build_object('endedBookings',count(*),'attendedBookings',count(*) filter(where a.uid is not null)) summary
    from app_private.experience_sessions s
    join app_private.experience_members m on m.cohort=s.cohort and m.agreed=c.version and m.state='CONFIRMED'
    left join app_private.experience_attendance a on a.session=s.id and a.uid=m.uid and a.source='HOST'
    where s.cohort=c.id and s.ends_at<=app_private.clock() and c.status not in ('CANCELLED','DRAFT')
      and app_private.experience_payment(c.id,m.uid) not in ('REFUND_PENDING','REFUNDED')
      and exists(select 1 from app_private.experience_events e
        where e.cohort=c.id and e.actor=m.uid and e.event='confirmed' and e.created_at<=s.starts_at)
  ) counts
  where c.id=cohort_id and app_private.experience_public(c)
$$;

create function public.community_activity_summary(group_id uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  with current_members as materialized (
    select m.user_id from public.group_members m where m.group_id=$1 and m.left_at is null and app_private.active(m.user_id)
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
    'attendedBookings',(select count(*) from bookings where attended))
  where app_private.active(auth.uid()) and (app_private.member(auth.uid(),$1) or
    (app_private.community_preview_open($1) and
      app_private.recruitment_viewer_state($1,auth.uid(),null,null,false,false,true)='eligible'))
$$;
revoke all on function public.community_activity_summary(uuid) from public,anon,authenticated;
grant execute on function public.community_activity_summary(uuid) to authenticated;
