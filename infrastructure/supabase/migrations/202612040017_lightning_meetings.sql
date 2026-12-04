create table app_private.lightning_venues (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  address text not null,
  source_url text not null check(source_url like 'https://%'),
  enabled boolean not null default true,
  unique(name,address)
);
alter table app_private.lightning_venues enable row level security;

insert into app_private.lightning_venues(id,name,address,source_url) values
  ('50000000-0000-4000-8000-000000000001','망원한강공원','서울특별시 마포구 마포나루길 467','https://hangang.seoul.go.kr/www/contents/666.do?mid=428'),
  ('50000000-0000-4000-8000-000000000002','문화비축기지','서울특별시 마포구 증산로 87','https://parks.seoul.go.kr/content.do?key=2604300014'),
  ('50000000-0000-4000-8000-000000000003','서울어린이대공원','서울특별시 광진구 능동로 216','https://parks.seoul.go.kr/content.do?key=2604070017');

create table app_private.lightning_meetings (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups on delete cascade,
  host uuid not null references public.profiles on delete cascade,
  request_id uuid not null,
  activity text not null check(activity in ('food','coffee','fitness','run','pc','walk','movie','study','other')),
  venue_id uuid not null references app_private.lightning_venues,
  venue text not null,
  address text not null,
  note text check(length(note)<=80),
  cost integer check(cost between 0 and 1000000),
  starts_at timestamptz not null,
  respond_by timestamptz not null check(respond_by<starts_at),
  version int not null default 1 check(version>0),
  status text not null default 'PENDING' check(status in ('PENDING','CONFIRMED','COMPLETED','CANCELLED','EXPIRED')),
  created_at timestamptz not null,
  unique(host,request_id)
);
create index lightning_host on app_private.lightning_meetings(host,created_at desc);
create index lightning_due on app_private.lightning_meetings(respond_by) where status in ('PENDING','CONFIRMED');

create table app_private.lightning_invitations (
  meeting_id uuid references app_private.lightning_meetings on delete cascade,
  recipient uuid references public.profiles on delete cascade,
  status text not null default 'INVITED' check(status in ('INVITED','ACCEPTED','DECLINED','WITHDRAWN','EXPIRED')),
  updated_at timestamptz not null,
  primary key(meeting_id,recipient)
);
create index lightning_invitations_recipient on app_private.lightning_invitations(recipient,meeting_id);

create table app_private.lightning_attendance (
  meeting_id uuid references app_private.lightning_meetings on delete cascade,
  user_id uuid references public.profiles on delete cascade,
  affirmed_at timestamptz not null,
  primary key(meeting_id,user_id)
);

create table app_private.lightning_notices (
  meeting_id uuid references app_private.lightning_meetings on delete cascade,
  user_id uuid references public.profiles on delete cascade,
  version int not null,
  kind text not null,
  primary key(meeting_id,user_id,version,kind)
);
alter table app_private.lightning_meetings enable row level security;
alter table app_private.lightning_invitations enable row level security;
alter table app_private.lightning_attendance enable row level security;
alter table app_private.lightning_notices enable row level security;

create function app_private.lightning_accepted(mid uuid) returns integer
language sql stable set search_path='' as $$
  select count(*)::int from app_private.lightning_invitations i join app_private.lightning_meetings m on m.id=i.meeting_id
  where i.meeting_id=mid and i.status='ACCEPTED' and app_private.met_in_group(m.host,i.recipient,m.group_id)
$$;

create function app_private.lightning_notice(m app_private.lightning_meetings,recipient uuid,sender uuid,kind text,heading text) returns void
language plpgsql set search_path='' as $$
begin
  if recipient=sender or not app_private.met_in_group(recipient,sender,m.group_id)
    or not coalesce((select meetings from app_private.experience_preferences where user_id=recipient),true) then return; end if;
  insert into app_private.lightning_notices values(m.id,recipient,m.version,kind) on conflict do nothing;
  if found then
    insert into public.notifications(user_id,title,body,path,created_at,chat_author)
    values(recipient,'번개약속 · '||heading,'약속 탭에서 확인해 주세요.','/lightning/'||m.id,app_private.clock(),sender);
  end if;
end $$;

create or replace function app_private.can_read_notice(uid uuid, heading text, sender uuid) returns boolean
language sql stable set search_path='' as $$
  select case when heading='새 그룹 메시지' then sender is not null and not app_private.pair_blocked(uid,sender)
    when heading like '번개약속 · %' then sender is not null and app_private.met(uid,sender)
      and coalesce((select meetings from app_private.experience_preferences where user_id=uid),true)
    else true end
$$;

create function app_private.lightning_status(m app_private.lightning_meetings) returns text
language sql stable set search_path='' as $$
  select case
    when m.status in ('CANCELLED','EXPIRED','COMPLETED') then m.status
    when not app_private.active(m.host) or not app_private.member(m.host,m.group_id) then 'CANCELLED'
    when m.starts_at<=app_private.clock()-interval '7 days' then 'EXPIRED'
    when app_private.lightning_accepted(m.id)>0 then 'CONFIRMED'
    when m.respond_by<=app_private.clock() then 'EXPIRED'
    else 'PENDING' end
$$;

create function app_private.lightning_card(uid uuid,m app_private.lightning_meetings) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('id',m.id,'version',m.version,'status',app_private.lightning_status(m),'host',m.host=uid,
    'hostName',p.nickname,'activity',m.activity,'venueId',m.venue_id,'venue',m.venue,'address',m.address,'note',m.note,'cost',m.cost,
    'startsAt',m.starts_at,'respondBy',m.respond_by,'now',app_private.clock(),
    'myStatus',case when i.status='INVITED' and m.respond_by<=app_private.clock() then 'EXPIRED' else i.status end,
    'affirmed',exists(select 1 from app_private.lightning_attendance where meeting_id=m.id and user_id=uid),
    'invitees',case when m.host=uid then (select coalesce(jsonb_agg(jsonb_build_object('id',f.user_id,'nickname',f.nickname,
      'status',case when j.status='INVITED' and m.respond_by<=app_private.clock() then 'EXPIRED' else j.status end)
      order by f.nickname,f.user_id),'[]') from app_private.lightning_invitations j join public.profiles f on f.user_id=j.recipient
      where j.meeting_id=m.id and app_private.met_in_group(uid,j.recipient,m.group_id)) else '[]'::jsonb end)
  from public.profiles p left join app_private.lightning_invitations i on i.meeting_id=m.id and i.recipient=uid
  where p.user_id=m.host and app_private.member(uid,m.group_id)
    and (uid=m.host or (i.recipient is not null and app_private.met_in_group(uid,m.host,m.group_id)))
$$;

create function public.lightning_read(action text,body jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); target uuid:=(body->>'target')::uuid; gid uuid:=(body->>'groupId')::uuid;
begin
  if uid is null or not app_private.active(uid) then raise exception '가입 및 인증을 완료해 주세요.'; end if;
  perform app_private.limit_action(uid,'lightning_read',60);
  if action='list' then
    return (select coalesce(jsonb_agg(card order by starts_at desc),'[]') from (
      select app_private.lightning_card(uid,m) card,m.starts_at from app_private.lightning_meetings m
      where m.host=uid or exists(select 1 from app_private.lightning_invitations i where i.meeting_id=m.id
        and i.recipient=uid and app_private.met_in_group(uid,m.host,m.group_id))
      order by m.starts_at desc limit 60) x where card is not null);
  elsif action='detail' then
    return (select app_private.lightning_card(uid,m) from app_private.lightning_meetings m where m.id=(body->>'id')::uuid);
  elsif action in ('groups','candidates','venues') then
    if not app_private.can_discover(uid) then raise exception 'E 모드에서 번개약속을 제안할 수 있어요.'; end if;
    if action='groups' then
      return (select coalesce(jsonb_agg(jsonb_build_object('id',g.id,'name',g.name) order by g.name,g.id),'[]')
        from public.groups g where app_private.member(uid,g.id) and g.status not in ('DISBANDED','EXPIRED')
          and exists(select 1 from public.group_members m where m.group_id=g.id and m.left_at is null
            and (target is null or m.user_id=target) and app_private.met_in_group(uid,m.user_id,g.id)));
    elsif action='candidates' then
      return (select coalesce(jsonb_agg(jsonb_build_object('id',p.user_id,'nickname',p.nickname,'photo',p.photo_path,
        'intent',app_private.intent_card(i)-'scope') order by coalesce(i.intensity,0) desc,p.nickname),'[]')
        from public.group_members m join public.profiles p using(user_id)
        left join app_private.meeting_intents i on i.user_id=p.user_id and i.scope in ('all','met') and i.ends_at>app_private.clock()
        where m.group_id=gid and m.left_at is null and app_private.met_in_group(uid,m.user_id,gid));
    else
      return (select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'address',address) order by name),'[]')
        from (select id,name,address from app_private.lightning_venues where enabled order by name,id limit 30) venues);
    end if;
  end if;
  raise exception '지원하지 않는 조회예요.';
end $$;

create function public.lightning_write(action text,body jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); mid uuid:=(body->>'id')::uuid; gid uuid; recipients uuid[]; requested uuid;
  t timestamptz; start_time timestamptz; cutoff timestamptz; raw_note text; notice_user uuid;
  m app_private.lightning_meetings; venue_row app_private.lightning_venues; response text; old_status text; new_status text;
begin
  if uid is null or not app_private.active(uid) then raise exception '가입 및 인증을 완료해 주세요.'; end if;
  if length(body::text)>2000 then raise exception '입력 범위를 확인해 주세요.'; end if;
  perform app_private.limit_action(uid,'lightning_write',12);
  perform app_private.lock_state();
  t:=case when app_private.mock() then app_private.clock() else clock_timestamp() end;

  if action='create' then
    if not app_private.can_discover(uid) then raise exception 'E 모드에서 번개약속을 제안할 수 있어요.'; end if;
    requested:=(body->>'requestId')::uuid;
    select * into m from app_private.lightning_meetings where host=uid and request_id=requested;
    if found then return app_private.lightning_card(uid,m); end if;
    gid:=(body->>'groupId')::uuid;
    if requested is null or not app_private.member(uid,gid) or not exists(
      select 1 from public.groups where id=gid and status not in ('DISBANDED','EXPIRED')
    ) or jsonb_typeof(body->'recipients') is distinct from 'array' then
      raise exception '함께 만났던 친구와 그룹을 골라 주세요.';
    end if;
    select array_agg(distinct value::uuid) into recipients from jsonb_array_elements_text(body->'recipients');
    if coalesce(cardinality(recipients),0) not between 1 and 5 or uid=any(recipients)
      or jsonb_array_length(body->'recipients')<>cardinality(recipients)
      or exists(select 1 from unnest(recipients) r(id) where id is null or not app_private.met_in_group(uid,id,gid))
      or exists(select 1 from unnest(recipients) a(id) cross join unnest(recipients) b(id)
        where a.id<b.id and not app_private.met_in_group(a.id,b.id,gid))
      then raise exception '모든 초대 대상이 같은 그룹의 인증 만남에서 서로 만난 적이 있어야 해요.'; end if;
    if exists(select 1 from app_private.lightning_meetings n join app_private.lightning_invitations i on i.meeting_id=n.id
      where n.host=uid and i.recipient=any(recipients) and ((i.status='DECLINED' and i.updated_at>t-interval '24 hours')
        or (n.status in ('PENDING','CONFIRMED') and n.starts_at>t and (i.status='ACCEPTED' or (i.status='INVITED' and n.respond_by>t)))))
      then raise exception '아직 응답을 기다리거나 최근에 거절한 친구가 있어요.'; end if;
    if (select count(*) from app_private.lightning_meetings where host=uid and created_at>t-interval '24 hours')>=6
      then raise exception '오늘 보낼 수 있는 번개약속 초대를 모두 보냈어요.'; end if;
  else
    select * into m from app_private.lightning_meetings where id=mid for update;
    if not found or app_private.lightning_card(uid,m) is null then raise exception '이 번개약속을 이용할 수 없어요.'; end if;
    if m.version is distinct from (body->>'version')::int then raise exception '약속이 바뀌었어요. 최신 내용을 확인해 주세요.'; end if;
    old_status:=app_private.lightning_status(m);
    if old_status not in ('PENDING','CONFIRMED') then
      if action='complete' and old_status='COMPLETED' then return app_private.lightning_card(uid,m); end if;
      if action='cancel' and old_status='CANCELLED' and m.host=uid then return app_private.lightning_card(uid,m); end if;
      raise exception '이미 끝난 번개약속이에요.';
    end if;
    gid:=m.group_id;
  end if;

  if action in ('create','revise') then
    if action='revise' and (m.host<>uid or not app_private.can_discover(uid) or t>=m.starts_at)
      then raise exception '약속을 변경할 수 있는 시간이 지났거나 권한이 없어요.'; end if;
    select * into venue_row from app_private.lightning_venues v where v.id=(body->>'venueId')::uuid and v.enabled;
    if not found then raise exception '공개 만남 장소를 골라 주세요.'; end if;
    start_time:=case body->>'preset'
      when 'now' then t+interval '20 min' when '30min' then t+interval '30 min'
      when 'hour' then t+interval '1 hour'
      when 'tonight' then (date_trunc('day',t at time zone 'Asia/Seoul')+interval '19 hours') at time zone 'Asia/Seoul'
      when 'custom' then (body->>'startsAt')::timestamptz end;
    cutoff:=coalesce((body->>'respondBy')::timestamptz,least(start_time-interval '5 minutes',t+interval '24 hours'));
    raw_note:=nullif(trim(body->>'note'),'');
    if start_time is null or start_time<t+interval '15 min' or start_time>t+interval '7 days'
      or cutoff<t+interval '5 min' or cutoff>=start_time or cutoff>t+interval '24 hours' then
      raise exception '시작 시간과 응답 마감을 확인해 주세요. 응답 시간은 최소 5분, 최대 24시간이에요.';
    end if;
    if raw_note is not null and (length(raw_note)>80 or raw_note ~ '[[:cntrl:]@/]|[0-9]{3}|[0-9]+[[:space:]-]*[가-힣]?호'
      or raw_note ~* '(http|카톡|텔레그램|연락처|인스타|집주소)') then raise exception '한 줄 설명에 연락처나 개인 주소를 입력할 수 없어요.'; end if;
    if action='create' then
      insert into app_private.lightning_meetings(group_id,host,request_id,activity,venue_id,venue,address,note,cost,starts_at,respond_by,created_at)
      values(gid,uid,requested,body->>'activity',venue_row.id,venue_row.name,venue_row.address,raw_note,(body->>'cost')::int,start_time,cutoff,t)
      returning * into m;
      insert into app_private.lightning_invitations(meeting_id,recipient,updated_at)
        select m.id,id,t from unnest(recipients) id;
      perform app_private.event(uid,'lightning_created',m.id);
    else
      update app_private.lightning_meetings set activity=body->>'activity',venue_id=venue_row.id,venue=venue_row.name,
        address=venue_row.address,note=raw_note,cost=(body->>'cost')::int,starts_at=start_time,respond_by=cutoff,
        version=version+1,status='PENDING' where id=mid returning * into m;
      update app_private.lightning_invitations i set status='INVITED',updated_at=t
        where i.meeting_id=m.id and i.status in ('INVITED','ACCEPTED') and app_private.met_in_group(uid,i.recipient,gid);
    end if;
    for notice_user in select i.recipient from app_private.lightning_invitations i where i.meeting_id=m.id and i.status='INVITED' loop
      perform app_private.lightning_notice(m,notice_user,uid,action,case when action='create' then '새 초대가 왔어요' else '약속 내용이 바뀌었어요' end);
    end loop;
  elsif action='cancel' then
    if m.host<>uid then raise exception '개설자만 약속을 취소할 수 있어요.'; end if;
    update app_private.lightning_meetings set status='CANCELLED' where id=m.id returning * into m;
    for notice_user in select i.recipient from app_private.lightning_invitations i where i.meeting_id=m.id and i.status in ('INVITED','ACCEPTED') loop
      perform app_private.lightning_notice(m,notice_user,uid,'cancel','약속이 취소됐어요');
    end loop;
  elsif action in ('accept','decline','withdraw') then
    select status into response from app_private.lightning_invitations where meeting_id=m.id and recipient=uid;
    if (action,response) in (('accept','ACCEPTED'),('decline','DECLINED'),('withdraw','WITHDRAWN')) then
      return app_private.lightning_card(uid,m);
    end if;
    if response is null or (action in ('accept','decline') and (response<>'INVITED' or t>=m.respond_by))
      or (action='withdraw' and (response<>'ACCEPTED' or t>=m.starts_at)) then
      raise exception '응답할 수 있는 초대가 아니에요.';
    end if;
    if action='accept' and (app_private.lightning_accepted(m.id)>=5 or exists(
      select 1 from app_private.lightning_invitations i where i.meeting_id=m.id and i.status='ACCEPTED'
        and not app_private.met_in_group(uid,i.recipient,gid)
    )) then raise exception '현재 참여 중인 친구들과 함께할 수 없어요.'; end if;
    update app_private.lightning_invitations set status=case action
      when 'accept' then 'ACCEPTED' when 'decline' then 'DECLINED' else 'WITHDRAWN' end,updated_at=t
      where meeting_id=m.id and recipient=uid;
    new_status:=app_private.lightning_status(m);
    update app_private.lightning_meetings set status=new_status where id=m.id returning * into m;
    perform app_private.event(uid,'lightning_'||action,m.id);
    perform app_private.lightning_notice(m,m.host,uid,action||uid::text,case action when 'accept' then '친구가 초대를 수락했어요'
      when 'decline' then '친구가 초대에 응답했어요' else '친구가 참석을 취소했어요' end);
    if new_status='CONFIRMED' and old_status<>'CONFIRMED' then
      perform app_private.lightning_notice(m,uid,m.host,'confirmed','약속이 성립했어요');
    end if;
  elsif action='complete' then
    if old_status<>'CONFIRMED' or t<m.starts_at or t>m.starts_at+interval '7 days'
      or (uid<>m.host and not exists(select 1 from app_private.lightning_invitations i
        where i.meeting_id=m.id and i.recipient=uid and i.status='ACCEPTED')) then
      raise exception '참석자가 약속 시간 이후에 만남을 확인할 수 있어요.';
    end if;
    insert into app_private.lightning_attendance values(m.id,uid,t) on conflict do nothing;
    if exists(select 1 from app_private.lightning_attendance a where a.meeting_id=m.id and a.user_id=m.host)
      and exists(select 1 from app_private.lightning_attendance a join app_private.lightning_invitations i
        on i.meeting_id=a.meeting_id and i.recipient=a.user_id and i.status='ACCEPTED'
        where a.meeting_id=m.id and app_private.met_in_group(m.host,a.user_id,m.group_id)) then
      update app_private.lightning_meetings set status='COMPLETED' where id=m.id returning * into m;
      perform app_private.event(uid,'lightning_completed',m.id);
    end if;
  else raise exception '지원하지 않는 요청이에요.';
  end if;
  return app_private.lightning_card(uid,m);
end $$;

alter function app_private.experience_maintenance() rename to experience_maintenance_v4;
create function app_private.experience_maintenance() returns void
language plpgsql security definer set search_path='' as $$
declare t timestamptz:=app_private.clock(); m app_private.lightning_meetings; i app_private.lightning_invitations;
begin
  perform app_private.experience_maintenance_v4();
  delete from app_private.meeting_intents where ends_at<=t;
  delete from app_private.discovery_exposure where day<(t at time zone 'Asia/Seoul')::date-30;
  for m in select * from app_private.lightning_meetings where status in ('PENDING','CONFIRMED')
    and (respond_by<=t or starts_at between t and t+interval '1 hour')
    and (starts_at>=t-interval '1 day' or starts_at<=t-interval '7 days' or status='PENDING')
    order by starts_at desc limit 300 for update skip locked loop
    if m.respond_by<=t then
      for i in update app_private.lightning_invitations set status='EXPIRED',updated_at=t
        where meeting_id=m.id and status='INVITED' returning * loop
        perform app_private.lightning_notice(m,i.recipient,m.host,'invitation_expired','초대 응답 시간이 지났어요');
      end loop;
      update app_private.lightning_meetings set status=app_private.lightning_status(m) where id=m.id
        and status is distinct from app_private.lightning_status(m);
    end if;
    if app_private.lightning_status(m)='CONFIRMED' and m.starts_at between t and t+interval '1 hour' then
      for i in select * from app_private.lightning_invitations where meeting_id=m.id and status='ACCEPTED' loop
        perform app_private.lightning_notice(m,i.recipient,m.host,'reminder','곧 약속이 시작돼요');
        perform app_private.lightning_notice(m,m.host,i.recipient,'reminder','곧 약속이 시작돼요');
      end loop;
    end if;
  end loop;
end $$;

revoke execute on all functions in schema app_private from public,anon,authenticated;
revoke execute on function public.lightning_read(text,jsonb),public.lightning_write(text,jsonb) from public,anon;
grant execute on function public.lightning_read(text,jsonb),public.lightning_write(text,jsonb) to authenticated;
