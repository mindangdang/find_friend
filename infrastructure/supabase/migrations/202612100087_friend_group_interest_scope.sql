-- Use the same audience rule for friend-group interest and program invitations.
create or replace function public.friend_points(action text,body jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare who uuid:=auth.uid(); other uuid:=(body->>'peer')::uuid; gid uuid:=(body->>'id')::uuid;
  place text:=body->>'scope'; current_intro app_private.activity_introductions; entry app_private.friend_points;
  today timestamptz:=date_trunc('day',app_private.clock() at time zone 'Asia/Seoul') at time zone 'Asia/Seoul';
  policy jsonb:=app_private.friend_point_policy();
begin
  if not app_private.active(who) then raise exception '가입 및 인증을 완료해 주세요.'; end if;
  if jsonb_typeof(body) is distinct from 'object' or length(body::text)>400 then raise exception '포인트 요청을 확인해 주세요.'; end if;
  if action='program_cost' then
    if not app_private.v82_people_scope(who,other,'friend_group',gid) then
      raise exception '함께할 수 있는 상대를 확인해 주세요.'; end if;
    return to_jsonb(app_private.friend_program_cost(who,other,gid));
  end if;
  if action='wallet' then
    return jsonb_build_object('balance',greatest(0,app_private.friend_points_balance(who)), 'debt',greatest(0,-app_private.friend_points_balance(who)),
      'dailyCap',policy->'dailyCap','earnedToday',(select coalesce(sum(delta),0) from app_private.friend_points
        where owner=who and created_at>=today and delta>0 and reason not in ('welcome','return')),
      'cost',jsonb_build_object('interest',-(policy->'delta'->>'interest')::int,'pair',-(policy->'delta'->>'pair')::int,
        'program',-(policy->'delta'->>'program')::int,'recall',-(policy->'delta'->>'recall')::int),
      'entries',coalesce((select jsonb_agg(jsonb_build_object('id',x.id,'delta',x.delta,'reason',x.reason,'at',x.created_at)
        order by x.created_at desc,x.id desc) from (select * from app_private.friend_points
          where owner=who order by created_at desc,id desc limit 20) x),'[]'));
  end if;
  perform app_private.lock_state();
  perform app_private.limit_action(who,'friend_point_write',30);
  if action='revoke_reward' and app_private.is_admin(who) then
    select * into entry from app_private.friend_points where id=gid and delta>0 and reversed is null;
    if not found or length(coalesce(btrim(body->>'note'),'')) not between 5 and 240 or not exists(
      select 1 from public.reports r left join public.messages m on m.id=r.target_message
      where r.id=($2->>'report')::uuid and r.status='RESOLVED'
        and (r.target_user=entry.owner or (m.author=entry.owner and m.id=entry.reference))
    ) then raise exception '위반 확인 기록, 보상 거래와 조정 사유를 확인해 주세요.'; end if;
    insert into app_private.friend_points(owner,reason,delta,reference,room,dedupe,policy,reversed,adjusted_by,moderation_report,adjustment_note)
      values(entry.owner,'revoke_reward',-entry.delta,entry.reference,entry.room,'revoke:'||entry.id,
        (policy->>'version')::int,entry.id,who,(body->>'report')::uuid,btrim(body->>'note'))
      on conflict(owner,dedupe) do nothing;
    return 'true';
  end if;
  if action='return' and app_private.is_admin(who) then
    select * into entry from app_private.friend_points where id=gid and delta<0;
    if not found then raise exception '반환할 사용 기록을 확인해 주세요.'; end if;
    if exists(select 1 from app_private.friend_points where reversed=entry.id) then return 'true'; end if;
    if entry.reason in ('interest','recall') then
      update app_private.activity_introductions set state='WITHDRAWN' where id=entry.reference and state='PENDING';
      if not found then raise exception '아직 응답하지 않은 무효 요청만 반환할 수 있어요.'; end if;
    elsif entry.reason='pair' then
      update app_private.friend_group_activities set state='CANCELLED' where id=entry.reference and state='VOTING';
      if not found then raise exception '아직 확정되지 않은 무효 제안만 반환할 수 있어요.'; end if;
    elsif entry.reason='program' then
      update app_private.joint_experience_requests set state='WITHDRAWN' where id=entry.reference and state='PENDING';
      if not found then raise exception '아직 응답하지 않은 무효 제안만 반환할 수 있어요.'; end if;
    end if;
    insert into app_private.friend_points(owner,reason,delta,reference,room,dedupe,policy,reversed,adjusted_by)
      values(entry.owner,'return',-entry.delta,entry.reference,entry.room,'return:'||entry.id,entry.policy,entry.id,who)
      on conflict(owner,dedupe) do nothing;
    return 'true';
  end if;
  if action is distinct from 'interest' or not coalesce(case place
    when 'friend_group' then app_private.v82_people_scope(who,other,'friend_group',gid)
    when 'recall' then app_private.friend_recall_pair(gid,who,other)
      and app_private.activity_preference(other)
    end,false) then raise exception '현재 이 사람에게 관심을 보낼 수 없어요.'; end if;
  select * into current_intro from app_private.activity_introductions i
    where least(i.sender,i.recipient)=least(who,other) and greatest(i.sender,i.recipient)=greatest(who,other);
  if found then
    if current_intro.sender=who and current_intro.context_id=gid and current_intro.scope=place
      and current_intro.state in ('PENDING','ACCEPTED') then return 'true'; end if;
    raise exception '이미 주고받은 요청이 있어요. 대화에서 상태를 확인해 주세요.';
  end if;
  if (select count(*) from app_private.activity_introductions where sender=who and created_at>=today)>=3
    or (select count(*) from app_private.activity_introductions where recipient=other and created_at>=today)>=5 then
    raise exception '오늘 보낼 수 있는 요청 한도에 도달했어요.'; end if;
  if (select count(*) from app_private.activity_introductions where sender=who and state='PENDING'
    and created_at>=app_private.clock()-interval '7 days')>=5 then
    raise exception '응답을 기다리는 요청을 먼저 확인해 주세요.'; end if;
  insert into app_private.activity_introductions(sender,recipient,scope,context_id,body,created_at)
    values(who,other,place,gid,'다음 활동을 함께하고 싶어요.',app_private.clock()) returning * into current_intro;
  perform app_private.friend_points_record(who,case when place='recall' then 'recall' else 'interest' end,
    'intro:'||current_intro.id,current_intro.id,case when place='friend_group' then gid end,other);
  perform app_private.notice(other,'함께 활동하고 싶다는 요청이 왔어요','받은 요청은 대화에서 확인할 수 있어요.','/conversations');
  return 'true';
end $$;
