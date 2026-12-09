-- Requests already emit a notice in the joint activity command.
drop trigger notify_joint_request on app_private.joint_experience_requests;
create trigger notify_joint_request
  after update of state on app_private.joint_experience_requests
  for each row execute function app_private.joint_request_notice();

create function app_private.activity_notice(viewer uuid, heading text, copy text, target text) returns void
language sql set search_path='' as $$
  select app_private.notice(viewer,heading,copy,target)
  where app_private.active(viewer) and exists (
    select 1 from public.private_user_data u where u.user_id=viewer and u.notifications_enabled)
$$;

create function app_private.activity_finance_notice() returns trigger
language plpgsql set search_path='' as $$
begin
  if new.state in ('COLLECTED','REFUNDED') then
    perform app_private.activity_notice(new.uid,
      case new.state when 'COLLECTED' then '참가비를 확인했어요' else '환불을 확인했어요' end,
      '활동에서 현재 참가 상태를 확인할 수 있어요.','/experiences/'||new.cohort);
  end if;
  return new;
end $$;

create function app_private.activity_cohort_change_notice() returns trigger
language plpgsql set search_path='' as $$
declare heading text;
begin
  if new.status='CANCELLED' and old.status is distinct from new.status then
    heading:='예정된 활동이 취소됐어요';
  elsif new.version is distinct from old.version and new.status='RECRUITING' then
    heading:='참가 조건이 변경됐어요';
  elsif new.announcement is distinct from old.announcement and btrim(new.announcement)<>'' then
    heading:='활동 운영 공지가 있어요';
  end if;
  if heading is not null then
    perform app_private.activity_notice(m.uid,heading,'활동에서 변경 내용과 다음 단계를 확인해 주세요.',
      '/experiences/'||new.id)
    from app_private.experience_members m where m.cohort=new.id and (
      case when new.status='CANCELLED' or new.announcement is distinct from old.announcement
        then m.state not in ('CANCELLED','REJECTED')
        else m.state in ('WAITING_TERMS','OFFERED') end);
  end if;
  return new;
end $$;

create function app_private.activity_pod_notice() returns trigger
language plpgsql set search_path='' as $$
begin
  if new.current is not null and new.current is distinct from new.previous then
    perform app_private.activity_notice(new.uid,'함께할 소그룹이 정해졌어요',
      '활동에서 내 소그룹을 확인할 수 있어요.','/experiences/'||new.cohort);
  end if;
  return new;
end $$;

create function app_private.activity_mutual_notice() returns trigger
language plpgsql set search_path='' as $$
begin
  if app_private.recall_mutual(new.session,new.owner,new.peer) then
    perform app_private.activity_notice(new.peer,'서로 다시 만나고 싶어 해요',
      '참석한 회차에서 확인해 주세요.','/experience-session/'||new.session);
  end if;
  return new;
end $$;

revoke all on function app_private.activity_notice(uuid,text,text,text), app_private.activity_finance_notice(),
  app_private.activity_cohort_change_notice(), app_private.activity_pod_notice(), app_private.activity_mutual_notice()
  from public,anon,authenticated;

create trigger notify_activity_finance after insert on app_private.experience_finance
  for each row execute function app_private.activity_finance_notice();
create trigger notify_activity_cohort_change before update of version,status,announcement on app_private.experience_cohorts
  for each row execute function app_private.activity_cohort_change_notice();
create trigger notify_activity_pod after insert on app_private.pod_assignment_events
  for each row execute function app_private.activity_pod_notice();
create trigger notify_activity_mutual after insert on app_private.recall_interests
  for each row execute function app_private.activity_mutual_notice();
