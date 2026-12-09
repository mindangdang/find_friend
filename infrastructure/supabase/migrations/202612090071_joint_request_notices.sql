create function app_private.joint_request_notice() returns trigger
language plpgsql set search_path='' as $$
declare
  viewer uuid;
  heading text;
  copy text;
begin
  if tg_op='INSERT' and new.state='PENDING' then
    viewer := new.recipient;
    heading := '같이할 활동 제안이 왔어요';
    copy := '일정과 참여 조건을 확인하고 함께할지 선택할 수 있어요.';
  elsif tg_op='UPDATE' and old.state is distinct from new.state then
    if new.state='ACCEPTED' then
      viewer := new.sender;
      heading := '같이할 활동 제안을 수락했어요';
      copy := '신청 상태와 내게 필요한 다음 단계를 확인해 주세요.';
    elsif new.state='DECLINED' then
      viewer := new.sender;
      heading := '같이할 활동 제안에 답변이 왔어요';
      copy := '공동 참여에서 제안 결과를 확인할 수 있어요.';
    end if;
  end if;
  if viewer is not null and app_private.active(viewer)
    and exists(select 1 from public.private_user_data u where u.user_id=viewer and u.notifications_enabled) then
    perform app_private.notice(viewer,heading,copy,'/joint-requests');
  end if;
  return new;
end
$$;
revoke all on function app_private.joint_request_notice() from public,anon,authenticated;

create trigger notify_joint_request
  after insert or update of state on app_private.joint_experience_requests
  for each row execute function app_private.joint_request_notice();
