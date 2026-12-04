alter table public.notifications add column experience_kind text
  check (experience_kind in ('saved_events','followups'));

create function app_private.experience_maintenance() returns void
language plpgsql security definer set search_path='' as $$
declare t timestamptz:=app_private.clock();
begin
  update app_private.activities a set status='EXPIRED',updated_at=clock_timestamp()
    where a.id in (select id from app_private.activities where kind='EVENT' and status in ('VERIFIED','PUBLISHED')
      and ends_at<=t order by ends_at limit 200 for update skip locked);
  delete from app_private.availability_windows w where w.ends_at<=t;
  if app_private.experience_enabled('activities') then
    with due as (
      select s.user_id,s.activity_id from app_private.activity_saves s
      join app_private.experience_preferences p on p.user_id=s.user_id and p.saved_events
      join app_private.activities a on a.id=s.activity_id and a.kind='EVENT'
      where app_private.activity_visible(a) and a.ends_at<=t+interval '24 hours'
        and app_private.active(s.user_id)
        and not exists(select 1 from app_private.experience_notices n
          where (n.user_id,n.kind,n.entity)=(s.user_id,'saved_events',s.activity_id))
      order by a.ends_at,s.activity_id,s.user_id limit 200
    ), queued as (
      insert into app_private.experience_notices(user_id,kind,entity)
      select user_id,'saved_events',activity_id from due on conflict do nothing returning *
    )
    insert into public.notifications(user_id,title,body,path,created_at,experience_kind)
    select user_id,'저장한 행사가 곧 끝나요','운영 시간과 예약 정보를 다시 확인해 보세요.',
      '/activity/'||entity,t,kind from queued;
  end if;
  if app_private.experience_enabled('meeting_followups') then
    with due as (
      select c.user_id,m.id from public.meetings m
      join public.meeting_checkins c on (c.meeting_id,c.version)=(m.id,m.version) and c.status='CHECKED_IN'
      join app_private.experience_preferences p on p.user_id=c.user_id and p.followups
      where m.verified_at between t-interval '48 hours' and t-interval '24 hours'
        and app_private.active(c.user_id) and app_private.member(c.user_id,m.group_id)
        and not exists(select 1 from app_private.meeting_followups f where (f.meeting_id,f.user_id)=(m.id,c.user_id))
        and not exists(select 1 from app_private.experience_notices n
          where (n.user_id,n.kind,n.entity)=(c.user_id,'followups',m.id))
      order by m.verified_at,m.id,c.user_id limit 200
    ), queued as (
      insert into app_private.experience_notices(user_id,kind,entity)
      select user_id,'followups',id from due on conflict do nothing returning *
    )
    insert into public.notifications(user_id,title,body,path,created_at,experience_kind)
    select user_id,'지난 만남은 어땠나요?','원한다면 나만 볼 수 있는 응답을 남겨 보세요.',
      '/meeting/'||entity,t,kind from queued;
  end if;
end $$;

create or replace function public.claim_push() returns jsonb language sql security definer set search_path='' as $$
  with pending as (
    select n.id from public.notifications n
    left join app_private.experience_preferences p on p.user_id=n.user_id
    where n.push_processed_at is null and n.push_attempts<5
      and app_private.can_read_notice(n.user_id,n.title,n.chat_author)
      and coalesce(n.push_lease_until,'-infinity')<=now()
      and (p.quiet_from is null or mod(extract(hour from now() at time zone p.timezone)::int-p.quiet_from+24,24)
        >=mod(p.quiet_until-p.quiet_from+24,24) or n.path like '/deposit/%' or n.path like '/checkin/%')
    order by n.created_at limit 40 for update of n skip locked
  ), leased as (
    update public.notifications n set push_lease_until=now()+interval '2 minutes',push_attempts=push_attempts+1
    from pending p where n.id=p.id returning n.*
  )
  select coalesce(jsonb_agg(jsonb_build_object('id',n.id,'attempt',n.push_attempts,
    'messages',coalesce((select jsonb_agg(jsonb_build_object('to',d.token,'title',n.title,'body',n.body,'data',jsonb_build_object('path',n.path)))
      from public.device_tokens d join public.private_user_data u using(user_id)
      where d.user_id=n.user_id and u.status='ACTIVE' and u.notifications_enabled
        and case
          when n.experience_kind='saved_events' then coalesce(p.saved_events,false) and exists(
            select 1 from app_private.activity_saves s join app_private.activities a on a.id=s.activity_id
            where s.user_id=n.user_id and '/activity/'||a.id=n.path and app_private.activity_visible(a))
          when n.experience_kind='followups' then coalesce(p.followups,false) and n.created_at>now()-interval '24 hours'
            and exists(select 1 from public.meetings m where '/meeting/'||m.id=n.path and app_private.member(n.user_id,m.group_id))
          when n.path like '/group/%' or n.path='/groups' then coalesce(p.groups,true)
          when n.path like '/meeting/%' then coalesce(p.meetings,true)
          else true end),'[]'::jsonb)
  )),'[]'::jsonb) from leased n left join app_private.experience_preferences p on p.user_id=n.user_id
$$;

revoke execute on function app_private.experience_maintenance() from public,anon,authenticated;
select cron.schedule('dongne-experience-maintenance','*/5 * * * *','select app_private.experience_maintenance()');
