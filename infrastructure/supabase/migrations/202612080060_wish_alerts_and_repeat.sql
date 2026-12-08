create table app_private.experience_wish_queue (
  cohort uuid primary key references app_private.experience_cohorts on delete cascade
);
alter table app_private.experience_wish_queue enable row level security;

-- Process immediate and scheduled openings once. Keep future and temporarily unavailable openings queued.
create function app_private.deliver_experience_wishes(target uuid default null) returns void
language plpgsql security definer set search_path='' as $$
declare queued record;
begin
  for queued in
    select q.cohort,c.program,c.status='RECRUITING' and c.closes_at>app_private.clock() as enrollable
    from app_private.experience_wish_queue q join app_private.experience_cohorts c on c.id=q.cohort
    where (target is null or q.cohort=target) and (c.status<>'RECRUITING' or c.closes_at<=app_private.clock()
      or app_private.experience_public(c))
    order by c.opens_at,q.cohort limit 100 for update of q skip locked
  loop
    if queued.enrollable then
      insert into public.notifications(user_id,title,body,path,created_at)
      select distinct w.uid,'희망 활동의 새 일정이 열렸어요',p.title,'/experiences/'||queued.cohort,app_private.clock()
      from app_private.experience_programs p join app_private.experience_wishes w on w.activity=p.activity
        and app_private.intent_normalize(w.region)=app_private.intent_normalize(p.region)
      join public.private_user_data u on u.user_id=w.uid and u.notifications_enabled
      where p.id=queued.program and app_private.active(w.uid)
        and exists(select 1 from public.identity_verifications v where v.user_id=w.uid
          and (v.provider='mock')=p.fixture);
    end if;
    delete from app_private.experience_wish_queue q where q.cohort=queued.cohort;
  end loop;
end $$;

create function app_private.queue_experience_wishes() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.source is null and coalesce(new.admission,'IMMEDIATE')<>'INVITE' then
    insert into app_private.experience_wish_queue values (new.id) on conflict do nothing;
    perform app_private.deliver_experience_wishes(new.id);
  end if;
  return new;
end $$;
revoke all on function app_private.deliver_experience_wishes(uuid),app_private.queue_experience_wishes() from public,anon,authenticated;
create trigger experience_wish_on_publish after update of status on app_private.experience_cohorts
  for each row when (old.status='DRAFT' and new.status='RECRUITING')
  execute function app_private.queue_experience_wishes();
select cron.schedule('dongne-experience-wishes','*/5 * * * *','select app_private.deliver_experience_wishes()');

-- Voluntary reunions are separate, user-created 1:1 appointments verified after a shared program.
-- Multiple reunions by the same person in a Seoul calendar month count once.
create view app_private.monthly_voluntary_reunions as
with verified_reunions as (
  select p.host,p.direct_peer,date_trunc('month',p.verified_at at time zone 'Asia/Seoul')::date as month_start
  from app_private.v7_proposals p
  where p.direct_peer is not null and p.status='CONFIRMED' and p.verified_at is not null
    and app_private.v7_verified_attendee(p.id,p.host) and app_private.v7_verified_attendee(p.id,p.direct_peer)
    and exists(select 1 from public.identity_verifications i where i.user_id=p.host and i.provider<>'mock')
    and exists(select 1 from public.identity_verifications i where i.user_id=p.direct_peer and i.provider<>'mock')
    and exists (
      select 1 from app_private.experience_attendance a join app_private.experience_attendance b using(session)
      join app_private.experience_sessions s on s.id=a.session and s.ends_at<=p.created_at
      join app_private.experience_cohorts c on c.id=s.cohort
      join app_private.experience_programs e on e.id=c.program and not e.fixture
      where a.uid=p.host and b.uid=p.direct_peer and a.source='HOST' and b.source='HOST'
        and c.status not in ('CANCELLED','DRAFT')
    )
)
select month_start,count(distinct participant) users
from verified_reunions cross join lateral unnest(array[host,direct_peer]) participant
group by month_start;
revoke all on app_private.monthly_voluntary_reunions from public,anon,authenticated;
