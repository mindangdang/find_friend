create table app_private.activity_start_reminders (
  session uuid references app_private.experience_sessions on delete cascade,
  uid uuid references public.profiles on delete cascade,
  starts_at timestamptz not null,
  primary key (session, uid, starts_at)
);
alter table app_private.activity_start_reminders enable row level security;
revoke all on table app_private.activity_start_reminders from public, anon, authenticated;

create index experience_sessions_by_start on app_private.experience_sessions(starts_at);

create function app_private.deliver_activity_start_reminders() returns void
language sql set search_path='' as $$
  with pending as (
    select s.id, m.uid, s.starts_at
    from app_private.experience_sessions s
    join app_private.experience_cohorts c on c.id=s.cohort and c.status in ('RECRUITING','CLOSED')
    join app_private.experience_programs p on p.id=c.program and p.fixture=app_private.mock()
    join app_private.experience_members m on m.cohort=c.id and m.state='CONFIRMED' and m.agreed=c.version
    join public.private_user_data u on u.user_id=m.uid and u.notifications_enabled
    where s.starts_at>app_private.clock() and s.starts_at<=app_private.clock()+interval '24 hours'
      and app_private.active(m.uid)
  ), deliveries as (
    insert into app_private.activity_start_reminders(session,uid,starts_at)
    select id,uid,starts_at from pending
    on conflict do nothing returning session,uid
  )
  select app_private.activity_notice(d.uid,'예정된 활동이 곧 시작돼요',
    '활동에서 시작 시간과 장소, 준비물을 확인해 주세요.','/experiences/'||s.cohort)
  from deliveries d join app_private.experience_sessions s on s.id=d.session
$$;
revoke all on function app_private.deliver_activity_start_reminders() from public, anon, authenticated;

select cron.schedule('dongne-activity-start-reminders','*/5 * * * *','select app_private.deliver_activity_start_reminders()');
