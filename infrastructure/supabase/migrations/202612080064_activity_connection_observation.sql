-- Private monthly counts for the pilot. No message text or account-level data is exposed.
create view app_private.monthly_activity_connection_metrics as
with real_users as materialized (
  select distinct v.user_id from public.identity_verifications v
  where v.provider<>'mock' and not app_private.mock()
), introductions as materialized (
  select i.id,i.sender,i.recipient,i.context_id,i.scope,i.state,i.created_at,
    date_trunc('month',i.created_at at time zone 'Asia/Seoul')::date month_start
  from app_private.activity_introductions i
  join real_users sender on sender.user_id=i.sender join real_users receiver on receiver.user_id=i.recipient
  where i.scope='community' or exists(
    select 1 from app_private.experience_cohorts c join app_private.experience_programs p on p.id=c.program
    where c.id=i.context_id and not p.fixture
  )
), receipt_counts as (
  select month_start,recipient,count(*) n from introductions group by month_start,recipient
), receipt_ranks as (
  select month_start,n,row_number() over(partition by month_start order by n desc,recipient) position,
    count(*) over(partition by month_start) participants from receipt_counts
), concentration as (
  select month_start,max(participants) recipients,
    sum(n) filter(where position<=ceil(participants*.10))::numeric / sum(n) top_decile_receipt_share
  from receipt_ranks group by month_start
), conversion as (
  select i.month_start,count(*) introductions,count(distinct i.sender) senders,
    count(*) filter(where i.state='ACCEPTED') accepted_at_query,
    count(*) filter(where i.scope='program') program_introductions,
    count(*) filter(where i.scope='program' and exists(
      select 1 from app_private.experience_events e where e.cohort=i.context_id and e.actor=i.sender
        and e.event in ('applied','independent') and not e.fixture
        and e.created_at>=i.created_at and e.created_at<i.created_at+interval '30 days'
    )) senders_applied_within_30_days,
    count(*) filter(where i.scope='program' and exists(
      select 1 from app_private.experience_sessions s join app_private.experience_attendance a on a.session=s.id
      where s.cohort=i.context_id and a.uid=i.sender and a.source='HOST'
        and s.ends_at<=app_private.clock() and s.starts_at>=i.created_at and s.starts_at<i.created_at+interval '30 days'
    )) senders_attended_within_30_days
  from introductions i group by i.month_start
)
select c.*,d.recipients,d.top_decile_receipt_share
from conversion c join concentration d using(month_start)
where d.recipients>=10 and c.senders>=10;

revoke all on app_private.monthly_activity_connection_metrics from public,anon,authenticated;
