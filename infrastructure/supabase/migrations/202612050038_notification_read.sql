-- Keep the existing command contract while fixing the read action's ambiguous body reference.
alter function public.app_command(text,jsonb) set schema app_private;
alter function app_private.app_command(text,jsonb) rename to app_command_v62;
revoke all on function app_private.app_command_v62(text,jsonb) from public,anon,authenticated,service_role;

create function public.app_command(action text,body jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  uid uuid:=auth.uid();
  notice_id uuid;
  t timestamptz;
begin
  if action is distinct from 'read_notification' then return app_private.app_command_v62(action,body); end if;
  if uid is null then raise exception '로그인이 필요해요.'; end if;
  if length(coalesce(body::text,''))>16000 then raise exception '요청이 너무 길어요.'; end if;
  perform app_private.limit_action(uid,'commands',80);
  perform app_private.lock_state();
  t:=app_private.clock();
  if not app_private.active(uid) then raise exception '가입 및 인증을 완료해 주세요.'; end if;
  update public.profiles set last_active=t where user_id=uid and last_active<t-interval '10 minutes';
  notice_id:=(body->>'id')::uuid;
  update public.notifications n set read_at=t where n.user_id=uid and n.id=notice_id;
  return jsonb_build_object('ok',true);
end $$;

revoke all on function public.app_command(text,jsonb) from public,anon;
grant execute on function public.app_command(text,jsonb) to authenticated;
