create table app_private.friend_group_activities (
  id uuid primary key,
  room uuid not null references public.groups on delete cascade,
  proposer uuid not null references public.profiles on delete cascade,
  peer uuid references public.profiles on delete cascade,
  title text not null check(length(title) between 2 and 80),
  venue text not null check(length(venue) between 2 and 120),
  budget int not null check(budget between 0 and 1000000),
  minutes int not null check(minutes between 15 and 480),
  minimum int not null check(minimum between 2 and 6 and (peer is null or minimum=2)),
  options timestamptz[] not null check(cardinality(options) between 1 and 3),
  chosen int,
  state text not null default 'VOTING' check(state in ('VOTING','CONFIRMED','CANCELLED')),
  created_at timestamptz not null default app_private.clock(),
  check(proposer is distinct from peer)
);
create index friend_group_activity_room on app_private.friend_group_activities(room,created_at desc);
create table app_private.friend_group_ballots (
  activity uuid references app_private.friend_group_activities on delete cascade,
  uid uuid references public.profiles on delete cascade,
  choices int[] not null,
  confirmed boolean not null default false,
  attended boolean not null default false,
  primary key(activity,uid)
);
create index friend_group_confirmed_calendar on app_private.friend_group_ballots(uid,activity) where confirmed;
alter table app_private.friend_group_activities enable row level security;
alter table app_private.friend_group_ballots enable row level security;
revoke all on app_private.friend_group_activities,app_private.friend_group_ballots from public,anon,authenticated;

create table app_private.friend_group_programs (
  room uuid references public.groups on delete cascade,
  cohort uuid references app_private.experience_cohorts,
  version int not null,
  proposed_by uuid references public.profiles on delete set null,
  created_at timestamptz not null default app_private.clock(),
  primary key(room,cohort,version)
);
create table app_private.friend_group_program_selections (
  room uuid not null,
  cohort uuid not null,
  version int not null,
  uid uuid references public.profiles on delete cascade,
  primary key(cohort,version,uid),
  foreign key(room,cohort,version) references app_private.friend_group_programs on delete cascade
);
alter table app_private.friend_group_programs enable row level security;
alter table app_private.friend_group_program_selections enable row level security;
revoke all on app_private.friend_group_programs,app_private.friend_group_program_selections from public,anon,authenticated;

create function app_private.friend_recall_pair(sid uuid,a uuid,b uuid) returns boolean
language sql stable set search_path='' as $$
  select app_private.finished_attendance(sid,a) and app_private.finished_attendance(sid,b)
    and app_private.recall_allowed(sid,a,b) and app_private.recall_allowed(sid,b,a)
    and exists(select 1 from app_private.experience_sessions s
      join app_private.experience_cohorts c on c.id=s.cohort
      join app_private.friend_group_program_selections x on (x.cohort,x.version,x.uid)=(c.id,c.version,a)
      join app_private.friend_group_program_selections y on (y.cohort,y.version,y.uid)=(c.id,c.version,b)
      where s.id=sid and x.room<>y.room)
$$;
revoke all on function app_private.friend_recall_pair(uuid,uuid,uuid) from public,anon,authenticated;

create table app_private.friend_points (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null references public.profiles on delete cascade,
  reason text not null,
  delta int not null check(delta between -20 and 20 and delta<>0),
  reference uuid,
  room uuid,
  peer uuid,
  dedupe text not null,
  policy int not null,
  reversed uuid unique references app_private.friend_points,
  adjusted_by uuid references auth.users on delete set null,
  created_at timestamptz not null default app_private.clock(),
  unique(owner,dedupe)
);
create index friend_points_recent on app_private.friend_points(owner,created_at desc);
alter table app_private.friend_points enable row level security;
revoke all on app_private.friend_points from public,anon,authenticated;

create function app_private.friend_point_policy() returns jsonb language sql immutable set search_path='' as $$
  select '{"version":1,"dailyCap":20,"delta":{"welcome":10,"first":5,"restart":3,"reply":1,"exchange":2,
    "proposal":3,"vote":1,"confirmed":5,"attended":5,"interest":-5,"pair":-10,"program":-5,"recall":-5}}'::jsonb
$$;
create function app_private.friend_points_balance(who uuid) returns int language sql stable set search_path='' as $$
  select coalesce(sum(delta),0)::int from app_private.friend_points where owner=who
$$;

create function app_private.friend_points_record(who uuid, why text, key text, ref uuid, gid uuid, other uuid default null)
returns boolean language plpgsql set search_path='' as $$
declare rules jsonb:=app_private.friend_point_policy(); amount int:=(rules->'delta'->>why)::int; earned int;
  today timestamptz:=date_trunc('day',app_private.clock() at time zone 'Asia/Seoul') at time zone 'Asia/Seoul';
begin
  perform app_private.lock_state();
  if amount is null then raise exception '포인트 정책을 확인해 주세요.'; end if;
  if exists(select 1 from app_private.friend_points where owner=who and dedupe=key) then return false; end if;
  if amount<0 then
    if app_private.friend_points_balance(who)<-amount then raise exception '포인트가 부족해요. 잔액과 획득 방법을 확인해 주세요.'; end if;
  elsif why<>'welcome' then
    select coalesce(sum(delta),0) into earned from app_private.friend_points where owner=who
      and created_at>=today and delta>0 and reason not in ('welcome','return');
    if why='reply' and (select count(*) from app_private.friend_points where owner=who and reason='reply' and created_at>=today)>=5 then
      return false;
    end if;
    if why='exchange' and (select count(*) from app_private.friend_points where owner=who and reason='exchange' and created_at>=today)>=2 then
      return false;
    end if;
    amount:=least(amount,(rules->>'dailyCap')::int-earned);
    if amount<=0 then return false; end if;
  end if;
  insert into app_private.friend_points(owner,reason,delta,reference,room,peer,dedupe,policy)
    values(who,why,amount,ref,gid,other,key,(rules->>'version')::int) on conflict(owner,dedupe) do nothing;
  return found;
end $$;

create function app_private.friend_points_welcome() returns trigger language plpgsql set search_path='' as $$
declare who uuid;
begin
  for who in select m.user_id from public.group_members m where m.group_id=new.room and m.left_at is null loop
    perform app_private.friend_points_record(who,'welcome','welcome',new.id,new.room);
  end loop;
  return new;
end $$;
create trigger friend_points_welcome after update of state on app_private.friend_group_matches
  for each row when (old.state='PROPOSED' and new.state='ACTIVE') execute function app_private.friend_points_welcome();

create function app_private.friend_normalize_chat(message text) returns text language sql immutable set search_path='' as $$
  select regexp_replace(lower(message),'[^[:alnum:]가-힣]','','g')
$$;

create function app_private.friend_points_chat() returns trigger language plpgsql set search_path='' as $$
declare reply public.messages; previous timestamptz; normalized text:=app_private.friend_normalize_chat(new.body);
  day_key text:=(new.created_at at time zone 'Asia/Seoul')::date::text;
begin
  if not app_private.friend_room(new.author,new.group_id) or not exists(
    select 1 from public.group_members m where m.group_id=new.group_id and m.left_at is null
      and app_private.friend_room_pair(new.author,m.user_id,new.group_id)
  ) then return new; end if;

  if length(normalized)<2 or normalized ~ '^(.)\1+$' or exists(
    select 1 from public.messages m where m.group_id=new.group_id and m.author=new.author and m.id<>new.id
      and m.created_at>=new.created_at-interval '1 day'
      and (app_private.friend_normalize_chat(m.body)=normalized
        or (length(normalized)>=5 and left(app_private.friend_normalize_chat(m.body),8)=left(normalized,8)))
  ) or (select count(*) from public.messages m where m.group_id=new.group_id and m.author=new.author and m.id<>new.id
    and m.created_at>=new.created_at-interval '1 minute')>=3 then return new; end if;
  select max(created_at) into previous from public.messages where group_id=new.group_id and kind='TEXT' and id<>new.id;
  if not exists(select 1 from app_private.friend_points where room=new.group_id and reason='first') then
    perform app_private.friend_points_record(new.author,'first','first:'||new.group_id,new.id,new.group_id);
  elsif previous<=new.created_at-interval '48 hours' then
    if not exists(select 1 from app_private.friend_points where room=new.group_id and reason='restart' and dedupe='restart:'||new.group_id||':'||day_key) then
      perform app_private.friend_points_record(new.author,'restart','restart:'||new.group_id||':'||day_key,new.id,new.group_id);
    end if;
  end if;

  select * into reply from public.messages where id=new.reply_id and group_id=new.group_id and kind='TEXT';
  if not found or not app_private.friend_room_pair(new.author,reply.author,new.group_id)
    or reply.created_at<new.created_at-interval '7 days'
    or not exists(select 1 from public.group_members where group_id=new.group_id and user_id=new.author
      and left_at is null and joined_at<=reply.created_at)
    or exists(select 1 from app_private.friend_points where owner=new.author and reason='reply'
      and peer=reply.author and created_at>new.created_at-interval '5 minutes') then return new; end if;
  perform app_private.friend_points_record(new.author,'reply','reply:'||reply.id,new.id,new.group_id,reply.author);
  if exists(select 1 from public.messages x join public.messages earlier on earlier.id=x.reply_id and earlier.group_id=x.group_id
    where x.group_id=new.group_id and x.author=reply.author and earlier.author=new.author and x.kind='TEXT'
      and x.created_at>=new.created_at-interval '7 days') then
    perform app_private.friend_points_record(new.author,'exchange','exchange:'||reply.author||':'||day_key,new.id,new.group_id,reply.author);
  end if;
  return new;
end $$;
create index friend_points_room_conversation on app_private.friend_points(room,reason,dedupe) where reason in ('first','restart');
create index messages_group_author_time on public.messages(group_id,author,created_at desc);
create trigger friend_points_chat after insert on public.messages for each row
  when (new.kind='TEXT' and new.author is not null) execute function app_private.friend_points_chat();

-- Reuse the same consent-driven personal chat, withdrawal, block and report paths used by activities.
alter table app_private.activity_introductions drop constraint activity_introductions_scope_check;
alter table app_private.activity_introductions add check(scope in ('program','community','friend_group','recall'));

create function app_private.friend_group_receive(who uuid) returns boolean language sql stable set search_path='' as $$
  select coalesce((select receive from app_private.friend_group_queue where uid=who),false)
$$;

alter function app_private.activity_introduction_readable(app_private.activity_introductions,uuid)
  rename to activity_introduction_readable_before_friend_groups;
create function app_private.activity_introduction_readable(i app_private.activity_introductions,who uuid) returns boolean
language sql stable set search_path='' as $$
  select case i.scope
    when 'friend_group' then who in (i.sender,i.recipient)
      and app_private.friend_room_pair(i.sender,i.recipient,i.context_id)
      and (i.state='ACCEPTED' or app_private.friend_group_receive(i.recipient))
    when 'recall' then who in (i.sender,i.recipient)
      and app_private.friend_recall_pair(i.context_id,i.sender,i.recipient)
      and (i.state='ACCEPTED' or app_private.activity_preference(i.recipient))
    else app_private.activity_introduction_readable_before_friend_groups(i,who) end
$$;

create function app_private.friend_pair_contact(a uuid,b uuid,gid uuid) returns boolean
language sql stable set search_path='' as $$
  select exists(select 1 from app_private.activity_introductions i
    where least(i.sender,i.recipient)=least(a,b) and greatest(i.sender,i.recipient)=greatest(a,b)
      and i.state='ACCEPTED' and app_private.activity_introduction_readable(i,a)
      and (gid is null or (i.scope,i.context_id)=('friend_group',gid)))
$$;

alter function app_private.friend_group_status(uuid) rename to friend_group_status_before_connections;
create function app_private.friend_group_status(who uuid) returns jsonb
language sql stable set search_path='' as $$
  with data as (select app_private.friend_group_status_before_connections(who) payload)
  select jsonb_set(payload,'{members}',coalesce((select jsonb_agg(
    jsonb_set(m,'{connected}',to_jsonb(app_private.friend_pair_contact(who,(m->>'id')::uuid,(payload->>'room')::uuid))) order by ordinality)
    from jsonb_array_elements(payload->'members') with ordinality as people(m,ordinality)),'[]')) from data
$$;
revoke all on function app_private.friend_group_status(uuid) from public,anon,authenticated;

create function public.friend_points(action text,body jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare who uuid:=auth.uid(); other uuid:=(body->>'peer')::uuid; gid uuid:=(body->>'id')::uuid;
  place text:=body->>'scope'; current_intro app_private.activity_introductions; entry app_private.friend_points;
  today timestamptz:=date_trunc('day',app_private.clock() at time zone 'Asia/Seoul') at time zone 'Asia/Seoul';
  policy jsonb:=app_private.friend_point_policy();
begin
  if not app_private.active(who) then raise exception '가입 및 인증을 완료해 주세요.'; end if;
  if jsonb_typeof(body) is distinct from 'object' or length(body::text)>400 then raise exception '포인트 요청을 확인해 주세요.'; end if;
  if action='wallet' then
    return jsonb_build_object('balance',app_private.friend_points_balance(who),'dailyCap',policy->'dailyCap',
      'cost',jsonb_build_object('interest',-(policy->'delta'->>'interest')::int,'pair',-(policy->'delta'->>'pair')::int,
        'program',-(policy->'delta'->>'program')::int,'recall',-(policy->'delta'->>'recall')::int),
      'entries',coalesce((select jsonb_agg(jsonb_build_object('id',x.id,'delta',x.delta,'reason',x.reason,'at',x.created_at)
        order by x.created_at desc,x.id desc) from (select * from app_private.friend_points
          where owner=who order by created_at desc,id desc limit 20) x),'[]'));
  end if;
  perform app_private.lock_state();
  perform app_private.limit_action(who,'friend_point_write',30);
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
    when 'friend_group' then app_private.friend_room_pair(who,other,gid) and app_private.friend_group_receive(other)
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
  insert into app_private.activity_introductions(sender,recipient,scope,context_id,body,created_at)
    values(who,other,place,gid,'다음 활동을 함께하고 싶어요.',app_private.clock()) returning * into current_intro;
  perform app_private.friend_points_record(who,case when place='recall' then 'recall' else 'interest' end,
    'intro:'||current_intro.id,current_intro.id,case when place='friend_group' then gid end,other);
  perform app_private.notice(other,'함께 활동하고 싶다는 요청이 왔어요','받은 요청은 대화에서 확인할 수 있어요.','/conversations');
  return 'true';
end $$;

revoke all on function app_private.friend_point_policy(),app_private.friend_points_balance(uuid),
  app_private.friend_points_record(uuid,text,text,uuid,uuid,uuid),app_private.friend_points_welcome(),
  app_private.friend_normalize_chat(text),app_private.friend_points_chat(),app_private.friend_group_receive(uuid),
  app_private.activity_introduction_readable(app_private.activity_introductions,uuid),app_private.friend_pair_contact(uuid,uuid,uuid),
  public.friend_points(text,jsonb) from public,anon,authenticated;
grant execute on function public.friend_points(text,jsonb) to authenticated;
