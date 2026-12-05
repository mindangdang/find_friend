-- Record only the already-confirmed meeting versions at the instant a recruited member joins.
-- A new version or a later meeting continues through the normal attendance flow.
create table app_private.recruitment_prior_confirmed (
  meeting_id uuid not null references public.meetings on delete cascade,
  version int not null,
  user_id uuid not null references public.profiles on delete cascade,
  primary key(meeting_id,version,user_id)
);
alter table app_private.recruitment_prior_confirmed enable row level security;
revoke all on app_private.recruitment_prior_confirmed from public,anon,authenticated;

create function app_private.recruitment_membership_history() returns trigger
language plpgsql set search_path='' as $$
begin
  insert into app_private.recruitment_prior_confirmed(meeting_id,version,user_id)
    select m.id,m.version,new.user_id from public.meetings m
    where m.group_id=new.group_id and m.status='CONFIRMED'
      and exists(select 1 from app_private.group_join_applications a
        join public.group_invitations i on (i.group_id,i.invitee)=(a.group_id,a.applicant_id)
        where a.group_id=new.group_id and a.applicant_id=new.user_id and a.approved_at is not null
          and a.state='PENDING' and i.status='ACCEPTED')
    on conflict do nothing;
  return new;
end $$;
create trigger recruitment_membership_history after insert on public.group_members
  for each row execute function app_private.recruitment_membership_history();

-- Both the individual and combined attendance commands write this consent row first.
create function app_private.recruitment_protect_confirmed() returns trigger
language plpgsql set search_path='' as $$
begin
  if exists(select 1 from app_private.recruitment_prior_confirmed p
    where (p.meeting_id,p.version,p.user_id)=(new.meeting_id,new.version,new.user_id))
    then raise exception '가입 전에 확정된 약속이에요. 다음 약속에 참여할 수 있어요.'; end if;
  return new;
end $$;
create trigger recruitment_protect_confirmed before insert on app_private.deposit_consents
  for each row execute function app_private.recruitment_protect_confirmed();

-- Verified check-ins supply the first-meeting funnel event. Use the application as the entity
-- and exclude any note, location, or financial data from the audit entry.
create unique index audit_recruitment_first_meeting on public.audit_logs(entity)
  where event='recruitment_first_meeting';

create function app_private.recruitment_first_meeting(mid uuid) returns void
language sql set search_path='' as $$
  insert into public.audit_logs(actor,event,entity,created_at)
  select a.applicant_id,'recruitment_first_meeting',a.id,app_private.clock()
  from public.meetings m join public.meeting_checkins c on (c.meeting_id,c.version)=(m.id,m.version)
  join public.meeting_participants p on (p.meeting_id,p.version,p.user_id)=(m.id,m.version,c.user_id)
  join app_private.group_join_applications a on (a.group_id,a.applicant_id)=(m.group_id,c.user_id)
  join public.group_invitations i on (i.group_id,i.invitee)=(a.group_id,a.applicant_id)
  join public.group_members member on (member.group_id,member.user_id)=(a.group_id,a.applicant_id)
  where m.id=mid and m.verified_at is not null and c.status='CHECKED_IN' and p.state='CHECKED_IN'
    and a.state='PENDING' and a.approved_at is not null and i.status='ACCEPTED' and c.checked_at>=member.joined_at
  on conflict do nothing
$$;

create function app_private.recruitment_track_meeting() returns trigger
language plpgsql set search_path='' as $$
begin
  if tg_table_name='meetings' then
    perform app_private.recruitment_first_meeting(new.id);
  else
    perform app_private.recruitment_first_meeting(new.meeting_id);
  end if;
  return new;
end $$;

create trigger recruitment_first_verified after update of verified_at on public.meetings
  for each row when (old.verified_at is null and new.verified_at is not null)
  execute function app_private.recruitment_track_meeting();
create trigger recruitment_later_checkin after update of state on public.meeting_participants
  for each row when (old.state is distinct from new.state and new.state='CHECKED_IN')
  execute function app_private.recruitment_track_meeting();

alter function app_private.invite_listed(uuid,uuid,uuid) rename to invite_listed_v61;
create function app_private.invite_listed(gid uuid,sender_id uuid,target_id uuid) returns boolean
language sql stable set search_path='' as $$
  select app_private.invite_listed_v61(gid,sender_id,target_id) and not exists(
    select 1 from app_private.group_join_applications a
    where (a.group_id,a.applicant_id)=(gid,target_id) and a.approved_at is not null
      and (app_private.recruitment_application_status(a)<>'APPROVED'
        or app_private.recruitment_state(gid,target_id,a.intent_id,a.criteria,true)='closed'))
$$;

revoke execute on function app_private.recruitment_membership_history(),app_private.recruitment_protect_confirmed(),
  app_private.recruitment_first_meeting(uuid),app_private.recruitment_track_meeting(),app_private.invite_listed(uuid,uuid,uuid)
  from public,anon,authenticated;
