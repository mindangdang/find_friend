-- Prompt suggestions are separate from messages and never invoke the message reward trigger.
create table app_private.friend_conversation_policy (
  singleton boolean primary key default true check (singleton),
  enabled boolean not null default true,
  silence_hours int not null default 6 check (silence_hours between 1 and 48),
  recommendation_hours int not null default 12 check (recommendation_hours between 1 and 96),
  planning_hours int not null default 24 check (planning_hours between recommendation_hours and 96),
  min_gap_hours int not null default 6 check (min_gap_hours between 1 and 48),
  daily_limit int not null default 2 check (daily_limit between 1 and 3),
  group_limit int not null default 3 check (group_limit between 1 and 5)
);
insert into app_private.friend_conversation_policy default values;

create table app_private.friend_conversation_prompts (
  id uuid primary key default gen_random_uuid(),
  room uuid not null references public.groups on delete cascade,
  kind text not null check (kind in ('ICEBREAKER','EXPERIENCE','FOLLOWUP','ACTIVITY','PLANNING')),
  theme text not null check (theme in ('exercise','boxing','cafe','study','food','general')),
  created_at timestamptz not null default app_private.clock(),
  unique (room,kind)
);
create index friend_conversation_prompts_room_time on app_private.friend_conversation_prompts(room,created_at desc);

create table app_private.friend_conversation_prompt_views (
  prompt uuid references app_private.friend_conversation_prompts on delete cascade,
  viewer uuid references public.profiles on delete cascade,
  shown_at timestamptz,
  notified_at timestamptz,
  dismissed_at timestamptz,
  answered_at timestamptz,
  variant int not null default 0 check (variant between 0 and 2),
  primary key (prompt,viewer)
);

create table app_private.friend_conversation_sends (
  room uuid references public.groups on delete cascade,
  sender uuid references public.profiles on delete cascade,
  token uuid,
  message uuid not null references public.messages on delete cascade,
  primary key (room,sender,token)
);

alter table app_private.friend_conversation_policy enable row level security;
alter table app_private.friend_conversation_prompts enable row level security;
alter table app_private.friend_conversation_prompt_views enable row level security;
alter table app_private.friend_conversation_sends enable row level security;
revoke all on app_private.friend_conversation_policy,app_private.friend_conversation_prompts,
  app_private.friend_conversation_prompt_views,app_private.friend_conversation_sends from public,anon,authenticated;

create function app_private.friend_conversation_theme(gid uuid) returns text
language sql stable set search_path='' as $$
  select case
    when i.theme_key='boxing' then 'boxing'
    when i.theme_key in ('purpose:exercise','category:exercise','run','training') or a.category='exercise' then 'exercise'
    when i.theme_key='cafe-study' then 'study'
    when i.theme_key in ('category:cafe','coffee') or a.category='cafe' then 'cafe'
    when i.theme_key in ('purpose:study','category:study','book','reading') or a.category='study' then 'study'
    when i.theme_key in ('category:food','food') or a.category='food' then 'food'
    else 'general'
  end
  from (select gid as room) g left join app_private.friend_group_identity i on i.room=g.room
  left join app_private.intent_activities a on a.id=i.theme_key
$$;

create function app_private.friend_conversation_state(gid uuid, viewer uuid default null) returns jsonb
language plpgsql stable set search_path='' as $$
declare cfg app_private.friend_conversation_policy; life app_private.friend_group_engagement;
  t timestamptz:=app_private.clock(); total int; authors int; last_at timestamptz; reciprocal boolean;
  is_planning boolean; candidates boolean; stage text; next_kind text; hint text;
begin
  select * into cfg from app_private.friend_conversation_policy where singleton;
  select * into life from app_private.friend_group_engagement where room=gid;
  if life.room is null then return jsonb_build_object('stage','legacy'); end if;
  if life.state in ('EXPIRED','CLOSED') or (life.state in ('TRIAL','EXTENDED') and life.deadline<=t) then
    return jsonb_build_object('stage','closed');
  end if;
  if viewer is not null and not app_private.friend_intro_complete(viewer,gid) then
    return jsonb_build_object('stage','intro_pending');
  end if;
  if life.state in ('ACTIVITY_AGREED','ESTABLISHED') then return jsonb_build_object('stage','activity_agreed'); end if;
  with recent as materialized (
    select m.id,m.author,m.reply_id,m.created_at from public.messages m
    join public.group_members gm on (gm.group_id,gm.user_id)=(m.group_id,m.author)
    where m.group_id=gid and gm.left_at is null and gm.joined_at<=m.created_at
      and m.kind='TEXT' and m.activity_id is null and m.created_at>=life.activated_at
      and app_private.active(m.author)
      and (viewer is null or app_private.friend_group_chat_pair(viewer,m.author,gid)
        and m.created_at>=app_private.group_chat_since(viewer,gid))
    order by m.created_at desc,m.id desc limit 100
  ), replies as materialized (
    select distinct r.author as sender, original.author as peer
    from recent r join recent original on original.id=r.reply_id
    where r.author<>original.author and not app_private.discovery_blocked(r.author,original.author)
  )
  select count(*)::int,count(distinct r.author)::int,max(r.created_at),
    exists(select 1 from replies r1 join replies r2 on (r1.sender,r1.peer)=(r2.peer,r2.sender))
    into total,authors,last_at,reciprocal
    from recent r;
  select exists(select 1 from app_private.friend_group_activities a
    where a.room=gid and a.peer is null and a.state='VOTING'
      and not exists(select 1 from app_private.v7_proposals proposal where proposal.friend_activity=a.id)
      and exists(select 1 from unnest(a.options) s where s>t)) into candidates;
  is_planning:=candidates and t>=life.activated_at+make_interval(hours=>cfg.planning_hours);
  if total=0 then
    stage:='not_started';
    next_kind:=case
      when is_planning then 'PLANNING'
      when t>=life.activated_at+make_interval(hours=>cfg.silence_hours)
        and exists(select 1 from app_private.friend_conversation_prompts where room=gid and kind='ICEBREAKER') then 'EXPERIENCE'
      else 'ICEBREAKER' end;
  elsif last_at<=t-make_interval(hours=>cfg.silence_hours) then
    stage:='inactive';
    next_kind:=case when is_planning then 'PLANNING' else 'ACTIVITY' end;
  elsif authors=1 then
    stage:='one_sided';
    if total>=2 or t>=last_at+make_interval(hours=>cfg.silence_hours)/2 then next_kind:='FOLLOWUP'; end if;
  else
    stage:='active';
  end if;
  if is_planning and stage not in ('active','one_sided') then stage:='planning'; end if;
  if candidates and (total>0 or t>=life.activated_at+make_interval(hours=>cfg.recommendation_hours)) then
    hint:=case when is_planning and stage<>'active' and not reciprocal then 'plan' else 'recommend' end;
  end if;
  return jsonb_build_object('stage',stage,'promptKind',case when cfg.enabled then next_kind end,
    'activityHint',hint,'reciprocal',reciprocal);
end $$;

create function app_private.friend_conversation_prepare(gid uuid) returns void
language plpgsql set search_path='' as $$
declare cfg app_private.friend_conversation_policy; t timestamptz:=app_private.clock(); next_kind text;
begin
  select * into cfg from app_private.friend_conversation_policy where singleton;
  if not cfg.enabled or not exists(select 1 from app_private.friend_group_engagement e
    where e.room=gid and e.state in ('TRIAL','EXTENDED') and e.deadline>t)
    or not exists(select 1 from public.group_members m where m.group_id=gid and m.left_at is null
    and app_private.friend_room(m.user_id,gid) and app_private.friend_intro_complete(m.user_id,gid)) then return; end if;
  perform pg_advisory_xact_lock(hashtextextended(gid::text,21437));
  next_kind:=app_private.friend_conversation_state(gid)->>'promptKind';
  if next_kind is null or exists(select 1 from app_private.friend_conversation_prompts where room=gid
    group by room having count(*)>=cfg.group_limit or max(created_at)>t-make_interval(hours=>cfg.min_gap_hours)
      or count(*) filter (where (created_at at time zone 'Asia/Seoul')::date=(t at time zone 'Asia/Seoul')::date)>=cfg.daily_limit)
    then return; end if;
  insert into app_private.friend_conversation_prompts(room,kind,theme)
    values(gid,next_kind,app_private.friend_conversation_theme(gid)) on conflict(room,kind) do nothing;
end $$;

create function public.friend_group_conversation(action text,body jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare who uuid:=auth.uid(); gid uuid; wanted uuid; stage_data jsonb; current_prompt app_private.friend_conversation_prompts;
  seen app_private.friend_conversation_prompt_views; t timestamptz:=app_private.clock();
begin
  if jsonb_typeof(body) is distinct from 'object' or length(body::text)>300
    or action is null or action not in ('status','rotate','dismiss') then raise exception '대화 도우미 요청을 확인해 주세요.'; end if;
  gid:=(body->>'room')::uuid;
  wanted:=(body->>'prompt')::uuid;
  if not app_private.friend_room(who,gid) or not app_private.friend_intro_complete(who,gid) then
    raise exception '이 대화 도우미를 이용할 수 없어요.';
  end if;
  perform pg_advisory_xact_lock_shared(21437,1);
  perform pg_advisory_xact_lock(hashtextextended(gid::text,21437));
  if not app_private.friend_room(who,gid) or not app_private.friend_intro_complete(who,gid) then
    raise exception '이 대화 도우미를 이용할 수 없어요.';
  end if;
  perform app_private.friend_conversation_prepare(gid);
  stage_data:=app_private.friend_conversation_state(gid,who);
  select p.* into current_prompt from app_private.friend_conversation_prompts p where p.room=gid
    and (p.kind=stage_data->>'promptKind' or stage_data->>'stage' in ('not_started','one_sided','inactive','planning')
      and p.created_at>=t-interval '24 hours' and stage_data->>'promptKind' is not null)
    order by p.created_at desc,p.id desc limit 1;
  if action<>'status' and (wanted is null or wanted is distinct from current_prompt.id) then
    raise exception '대화 주제가 바뀌었어요. 새로고침 후 다시 확인해 주세요.';
  end if;
  if current_prompt.id is not null then
    if action='status' then
      insert into app_private.friend_conversation_prompt_views(prompt,viewer,shown_at)
      values(current_prompt.id,who,t) on conflict on constraint friend_conversation_prompt_views_pkey
      do update set shown_at=excluded.shown_at where friend_conversation_prompt_views.shown_at is null
      returning * into seen;
      if found then perform app_private.event(who,'friend_conversation_prompt_shown',current_prompt.id); end if;
    else
      perform app_private.limit_action(who,'friend_conversation_prompt',4);
      if action='rotate' then
        update app_private.friend_conversation_prompt_views v set variant=least(2,v.variant+1)
          where v.prompt=wanted and v.viewer=who and v.shown_at is not null and v.dismissed_at is null;
      else
        update app_private.friend_conversation_prompt_views v set dismissed_at=t
          where v.prompt=wanted and v.viewer=who and v.dismissed_at is null;
      end if;
    end if;
    select * into seen from app_private.friend_conversation_prompt_views v
      where v.prompt=current_prompt.id and v.viewer=who;
  end if;
  return jsonb_build_object('stage',stage_data->>'stage','activityHint',stage_data->>'activityHint',
    'prompt',case when current_prompt.id is not null and seen.shown_at is not null and seen.dismissed_at is null
      and seen.answered_at is null then jsonb_build_object('id',current_prompt.id,'kind',current_prompt.kind,
        'theme',current_prompt.theme,'variant',seen.variant) end);
exception when invalid_text_representation then raise exception '대화 도우미 요청을 확인해 주세요.';
end $$;

create function app_private.friend_conversation_notify_first(gid uuid) returns void
language plpgsql set search_path='' as $$
declare first_prompt uuid; viewer uuid; t timestamptz:=app_private.clock();
begin
  if extract(hour from t at time zone 'Asia/Seoul') not between 9 and 20
    or app_private.friend_conversation_state(gid)->>'stage'<>'not_started' then return; end if;
  select id into first_prompt from app_private.friend_conversation_prompts
    where room=gid and kind='ICEBREAKER' and created_at>=t-interval '12 hours';
  if first_prompt is null then return; end if;
  for viewer in
    insert into app_private.friend_conversation_prompt_views(prompt,viewer,notified_at)
    select first_prompt,m.user_id,t from public.group_members m
    join public.private_user_data u on u.user_id=m.user_id and u.notifications_enabled
    where m.group_id=gid and m.left_at is null and app_private.friend_room(m.user_id,gid)
      and app_private.friend_intro_complete(m.user_id,gid)
    on conflict on constraint friend_conversation_prompt_views_pkey
    do update set notified_at=excluded.notified_at where friend_conversation_prompt_views.notified_at is null
      and friend_conversation_prompt_views.shown_at is null
    returning friend_conversation_prompt_views.viewer
  loop
    perform app_private.notice(viewer,'첫 대화 주제가 준비됐어요','그룹 대화에서 가볍게 이야기를 시작해 보세요.','/group/'||gid);
  end loop;
end $$;

-- Keep the existing schedule; only groups with a current trial (up to 100 per run) need preparation.
alter function app_private.friend_group_job() rename to friend_group_job_before_conversation;
create function app_private.friend_group_job() returns void language plpgsql set search_path='' as $$
declare gid uuid;
begin
  perform app_private.friend_group_job_before_conversation();
  if not exists(select 1 from app_private.friend_conversation_policy where singleton and enabled) then return; end if;
  for gid in select room from app_private.friend_group_engagement
    where state in ('TRIAL','EXTENDED') and deadline>app_private.clock()
    order by hashtextextended(room::text, floor(extract(epoch from app_private.clock())/600)::bigint) limit 100
  loop
    perform app_private.friend_conversation_prepare(gid);
    perform app_private.friend_conversation_notify_first(gid);
  end loop;
end $$;

alter function app_private.groups_action(uuid,text,jsonb) rename to groups_action_before_conversation;
create function app_private.groups_action(uid uuid,action text,body jsonb) returns jsonb
language plpgsql set search_path='' as $$
declare gid uuid; request_token uuid; receipt uuid; wanted_reply uuid; prompt_id uuid; result jsonb; earned jsonb;
begin
  if action is null or action not in ('send_message','leave_group') then
    return app_private.groups_action_before_conversation(uid,action,body);
  end if;
  gid:=(body->>'groupId')::uuid;
  if not exists(select 1 from app_private.friend_group_matches where room=gid) then
    return app_private.groups_action_before_conversation(uid,action,body);
  end if;
  if action='leave_group' then
    result:=app_private.groups_action_before_conversation(uid,action,body);
    perform app_private.friend_engagement_sync(gid);
    return result;
  end if;
  if not app_private.friend_intro_complete(uid,gid) then
    raise exception '멤버 소개를 모두 확인하면 채팅에 참여할 수 있어요.';
  end if;
  if not app_private.friend_room(uid,gid) or not app_private.open_group(gid) then
    raise exception '현재 그룹에 메시지를 보낼 수 없어요.';
  end if;
  request_token:=(body->>'clientId')::uuid;
  wanted_reply:=(body->>'replyId')::uuid;
  prompt_id:=(body->>'promptId')::uuid;
  if wanted_reply is not null and not exists(select 1 from public.messages m where (m.group_id,m.id)=(gid,wanted_reply)
    and m.kind='TEXT' and m.author is not null and app_private.active(m.author)
    and m.created_at>=app_private.group_chat_since(uid,gid) and app_private.friend_group_chat_pair(uid,m.author,gid))
    then raise exception '이 메시지에는 답장할 수 없어요.'; end if;
  if request_token is not null then
    select s.message into receipt from app_private.friend_conversation_sends s where (s.room,s.sender,s.token)=(gid,uid,request_token);
  end if;
  if receipt is null then
    result:=app_private.groups_action_before_conversation(uid,action,body);
    receipt:=(result->>'id')::uuid;
    if request_token is not null then insert into app_private.friend_conversation_sends(room,sender,token,message)
      values(gid,uid,request_token,receipt); end if;
    if prompt_id is not null then
      update app_private.friend_conversation_prompt_views v set answered_at=app_private.clock()
      from app_private.friend_conversation_prompts p
      where (p.id,p.room,v.viewer)=(prompt_id,gid,uid) and v.prompt=p.id and v.shown_at is not null and v.answered_at is null
        and v.dismissed_at is null;
      if found then perform app_private.event(uid,'friend_conversation_prompt_answered',prompt_id); end if;
    end if;
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('reason',p.reason,'delta',p.delta) order by p.created_at,p.id),'[]'::jsonb)
    into earned from app_private.friend_points p where p.owner=uid and p.room=gid and p.reference=receipt
      and p.delta>0 and p.reversed is null and p.reason in ('first','restart','reply','exchange');
  return jsonb_build_object('id',receipt,'rewards',earned);
exception when invalid_text_representation then raise exception '메시지 요청을 확인해 주세요.';
end $$;

create or replace function app_private.messages_for(uid uuid,gid uuid,before_at timestamptz,before_id uuid) returns jsonb
language sql stable set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'author',x.author,'name',p.nickname,'text',x.body,
    'activityId',x.activity_id,'replyId',reply.id,'replyText',reply.body,'replyName',original.nickname,'kind',x.kind,'createdAt',x.created_at)
    order by x.created_at,x.id),'[]'::jsonb)
  from (select * from public.messages where group_id=gid and created_at>=app_private.group_chat_since(uid,gid)
    and app_private.friend_group_chat_pair(uid,author,gid) and (before_at is null or (created_at,id)<(before_at,before_id))
    order by created_at desc,id desc limit 60) x
  left join public.profiles p on p.user_id=x.author
  left join public.messages reply on reply.id=x.reply_id and reply.created_at>=app_private.group_chat_since(uid,gid)
    and reply.author is not null and app_private.active(reply.author) and app_private.friend_group_chat_pair(uid,reply.author,gid)
  left join public.profiles original on original.user_id=reply.author
  where public.can_read_group_chat(gid)
$$;

revoke all on function app_private.friend_conversation_theme(uuid),app_private.friend_conversation_state(uuid,uuid),
  app_private.friend_conversation_prepare(uuid),app_private.friend_conversation_notify_first(uuid),
  app_private.friend_group_job(),app_private.groups_action(uuid,text,jsonb),public.friend_group_conversation(text,jsonb)
  from public,anon,authenticated;
grant execute on function public.friend_group_conversation(text,jsonb) to authenticated;

-- Friend-group rewards already use the exclusive state gate. Take it before the
-- command's shared gate and room lock so simultaneous sends cannot deadlock upgrading it.
alter function public.app_command(text,jsonb) set schema app_private;
alter function app_private.app_command(text,jsonb) rename to app_command_before_friend_conversation;
revoke all on function app_private.app_command_before_friend_conversation(text,jsonb) from public,anon,authenticated;
create function public.app_command(action text,body jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare who uuid:=auth.uid();
begin
  if action='send_message' and who is not null and jsonb_typeof(body)='object' and length(body::text)<=16000 then
    if exists(select 1 from app_private.friend_group_matches m where m.room=(body->>'groupId')::uuid) then
      -- Keep the same lock order as other commands. The delegated rate limiter increments once.
      insert into app_private.rate_limits(user_id,action,bucket,count)
        values(who,'commands',date_trunc('minute',clock_timestamp()),0) on conflict do nothing;
      perform 1 from app_private.rate_limits r where r.user_id=who and r.action='commands' for update;
      perform app_private.lock_state();
    end if;
  end if;
  return app_private.app_command_before_friend_conversation(action,body);
end $$;
revoke all on function public.app_command(text,jsonb) from public,anon;
grant execute on function public.app_command(text,jsonb) to authenticated;
