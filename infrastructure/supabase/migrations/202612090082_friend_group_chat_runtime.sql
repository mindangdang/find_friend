-- Qualify request arguments where chat and queue columns share their names.
create or replace function app_private.groups_action(uid uuid,action text,body jsonb) returns jsonb
language plpgsql set search_path='' as $$
declare gid uuid:=(body->>'groupId')::uuid; wanted_reply uuid; result jsonb;
begin
  if not exists(select 1 from app_private.friend_group_matches where room=gid) then
    return app_private.groups_action_before_friend_matching(uid,action,body);
  end if;
  if action in ('invite','accept_invite','decline_invite') then
    raise exception '자동으로 매칭된 친구 그룹에서는 별도 멤버 초대를 받지 않아요.';
  end if;
  if action='send_message' then wanted_reply:=(body->>'replyId')::uuid; end if;
  if wanted_reply is not null and not exists (
    select 1 from public.messages m where m.group_id=gid and m.id=wanted_reply
      and m.created_at>=app_private.group_chat_since(uid,gid)
      and (m.author is null or not app_private.discovery_blocked(uid,m.author))
  ) then raise exception '이 메시지에는 답장할 수 없어요.'; end if;
  result:=app_private.groups_action_before_friend_matching(uid,action,body);
  if action='leave_group' then
    update app_private.friend_group_queue q set state='IDLE',match=null,intro_seen='{}'
      from app_private.friend_group_matches m where m.room=gid and (q.match,q.uid)=(m.id,$1);
    if app_private.member_count(gid)=0 then
      update app_private.friend_group_matches set state='CLOSED',expires_at=app_private.clock() where room=gid;
    end if;
    perform app_private.bump_friend_room(gid);
    perform app_private.event(uid,'friend_group_left',gid);
  end if;
  return result;
end $$;
-- Preserve the agreed label on legacy activity groups alongside V11 chat fields.
alter function app_private.group_card(uuid,uuid) rename to group_card_v11;
create function app_private.group_card(uid uuid,gid uuid) returns jsonb
language sql stable set search_path='' as $$
  select app_private.group_card_v11(uid,gid)||case when p.group_id is null then '{}'::jsonb
    else jsonb_build_object('intentTitle',p.label) end
  from (values (gid)) requested(id) left join app_private.intent_group_plans p on p.group_id=requested.id
$$;
revoke all on function app_private.group_card(uuid,uuid) from public,anon,authenticated;
