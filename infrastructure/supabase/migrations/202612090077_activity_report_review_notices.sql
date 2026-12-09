create function app_private.activity_report_review_notice() returns trigger
language plpgsql set search_path='' as $$
begin
  if old.status='OPEN' and new.status in ('RESOLVED','DISMISSED') and exists (
    select 1 from app_private.activity_report_evidence e where e.report=new.id
  ) then
    perform app_private.activity_notice(new.reporter,'안전 알림이 있어요',
      '접수하신 활동 신고 검토를 마쳤어요. 안전 설정에서 차단한 사용자를 확인할 수 있어요.',
      '/settings?section=privacy');
  end if;
  return new;
end $$;
revoke all on function app_private.activity_report_review_notice() from public, anon, authenticated;

create trigger notify_activity_report_review after update of status on public.reports
  for each row execute function app_private.activity_report_review_notice();
