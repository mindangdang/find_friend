-- Scope an archive entry to its original participants. It carries no photo or
-- response permission and keeps the original message and points ledger intact.
create function app_private.friend_expired_interest_visible(i app_private.activity_introductions,who uuid)
returns boolean language sql stable set search_path='' as $$
  select i.scope='friend_group' and i.state='PENDING' and who in (i.sender,i.recipient)
    and app_private.active(i.sender) and app_private.active(i.recipient)
    and not app_private.discovery_blocked(i.sender,i.recipient)
    and app_private.friend_group_receive(i.recipient)
    and exists(select 1 from app_private.friend_group_engagement e where e.room=i.context_id
      and e.state<>'CLOSED' and i.created_at<coalesce(e.ended_at,greatest(e.deadline,e.next_check_at))
      and not app_private.friend_engagement_open(e.room)
      and app_private.member(i.sender,e.room) and app_private.member(i.recipient,e.room))
$$;

alter function public.activity_connections(text,jsonb) set schema app_private;
alter function app_private.activity_connections(text,jsonb) rename to activity_connections_before_engagement;
create function public.activity_connections(action text,body jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare who uuid:=auth.uid();
begin
  if action is distinct from 'inbox' then return app_private.activity_connections_before_engagement(action,body); end if;
  if not coalesce(app_private.active(who),false) then raise exception '가입 및 인증을 완료해 주세요.'; end if;
  if jsonb_typeof(body) is distinct from 'object' or length(body::text)>2600 then raise exception '요청 내용을 확인해 주세요.'; end if;
  return (select coalesce(jsonb_agg(app_private.activity_introduction_view(x.message,who)||
    case when x.expired then '{"state":"EXPIRED","photo":null}'::jsonb else '{}'::jsonb end
    order by x.created_at desc,x.id),'[]') from (
    select i as message,i.created_at,i.id,e.expired from app_private.activity_introductions i
    cross join lateral (select app_private.friend_expired_interest_visible(i,who) expired) e
    where who in (i.sender,i.recipient) and (e.expired or app_private.activity_introduction_readable(i,who))
    order by i.created_at desc,i.id limit 80
  ) x);
end $$;

-- A pending request keeps its history when its prerequisite relationship scope
-- closes; the established acceptance and per-person enrollment rules still apply.
alter function app_private.joint_request_view(app_private.joint_experience_requests,uuid)
  rename to joint_request_view_before_engagement;
create function app_private.joint_request_view(r app_private.joint_experience_requests,who uuid) returns jsonb
language plpgsql stable set search_path='' as $$
declare item jsonb:=app_private.joint_request_view_before_engagement(r,who); gid uuid;
begin
  if item->>'state'='PENDING' then
    if r.discovery_scope='friend_group' then gid:=r.discovery_context;
    elsif r.discovery_scope='matched' then
      select i.context_id into gid from app_private.activity_introductions i
        where i.id=r.discovery_context and i.scope='friend_group';
    end if;
    if gid is not null and not app_private.friend_engagement_open(gid) then
      return jsonb_set(item,'{state}','"UNAVAILABLE"'::jsonb);
    end if;
  end if;
  return item;
end $$;

revoke all on function app_private.friend_expired_interest_visible(app_private.activity_introductions,uuid),
  app_private.activity_connections_before_engagement(text,jsonb),public.activity_connections(text,jsonb),
  app_private.joint_request_view_before_engagement(app_private.joint_experience_requests,uuid),
  app_private.joint_request_view(app_private.joint_experience_requests,uuid) from public,anon,authenticated;
grant execute on function public.activity_connections(text,jsonb) to authenticated;
