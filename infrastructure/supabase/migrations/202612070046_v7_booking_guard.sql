-- Legacy RPCs and V7 already serialize writes with app_private.lock_state().
create function app_private.v7_booking_overlaps(who uuid,starts timestamptz,finishes timestamptz,excluded uuid default null)
returns boolean language sql stable set search_path='' as $$
  select exists(select 1 from app_private.v7_participants r
    join app_private.v7_proposals p on p.id=r.proposal_id and p.status='CONFIRMED'
    where r.user_id=who and r.status='JOINED' and p.id is distinct from excluded
      and p.starts_at<finishes and p.ends_at>starts)
$$;

create or replace function app_private.v7_conflict(who uuid,from_at timestamptz,to_at timestamptz,excluded uuid) returns boolean
language sql stable set search_path='' as $$
  select app_private.v7_booking_overlaps(who,from_at,to_at,excluded)
    or exists(select 1 from public.meetings m join public.meeting_participants p
      on (p.meeting_id,p.version)=(m.id,m.version) and p.user_id=who
      where m.status in ('CONFIRMED','VERIFIED') and p.state in ('ATTENDING','CHECKED_IN')
        and m.starts_at<to_at and m.starts_at+interval '2 hours'>from_at)
    or exists(select 1 from app_private.lightning_meetings m
      where app_private.lightning_status(m)='CONFIRMED' and m.starts_at<to_at and m.starts_at+interval '15 minutes'>from_at
        and (m.host=who or exists(select 1 from app_private.lightning_invitations i
          where i.meeting_id=m.id and i.recipient=who and i.status='ACCEPTED')))
$$;

create function app_private.v7_legacy_booking_guard() returns trigger
language plpgsql set search_path='' as $$
declare regular public.meetings; lightning app_private.lightning_meetings; conflict_found boolean;
begin
  if tg_table_name='meetings' then
    if new.status<>'CONFIRMED' or old.status='CONFIRMED' then return new; end if;
    select exists(select 1 from public.meeting_participants r
      where (r.meeting_id,r.version)=(new.id,new.version) and r.state='ATTENDING'
        and app_private.v7_booking_overlaps(r.user_id,new.starts_at,new.starts_at+interval '2 hours'))
      into conflict_found;
  elsif tg_table_name='meeting_participants' then
    if new.state<>'ATTENDING' then return new; end if;
    select * into regular from public.meetings where id=new.meeting_id and version=new.version;
    conflict_found:=regular.status='CONFIRMED'
      and app_private.v7_booking_overlaps(new.user_id,regular.starts_at,regular.starts_at+interval '2 hours');
  else
    if new.status<>'ACCEPTED' or (tg_op='UPDATE' and old.status='ACCEPTED') then return new; end if;
    select * into lightning from app_private.lightning_meetings where id=new.meeting_id;
    conflict_found:=app_private.v7_booking_overlaps(new.recipient,lightning.starts_at,lightning.starts_at+interval '15 minutes')
      or app_private.v7_booking_overlaps(lightning.host,lightning.starts_at,lightning.starts_at+interval '15 minutes');
  end if;
  if conflict_found then raise exception '같은 시간에 확정된 약속이 있어요. 다른 시간을 골라 주세요.'; end if;
  return new;
end $$;
revoke all on function app_private.v7_booking_overlaps(uuid,timestamptz,timestamptz,uuid),
  app_private.v7_legacy_booking_guard() from public,anon,authenticated;

create trigger v7_no_overlapping_regular_confirmation before update of status on public.meetings
  for each row execute function app_private.v7_legacy_booking_guard();
create trigger v7_no_overlapping_regular_attendance before insert or update of state on public.meeting_participants
  for each row execute function app_private.v7_legacy_booking_guard();
create trigger v7_no_overlapping_lightning_acceptance before insert or update of status on app_private.lightning_invitations
  for each row execute function app_private.v7_legacy_booking_guard();
