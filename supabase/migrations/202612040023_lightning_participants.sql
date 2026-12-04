alter table app_private.lightning_meetings drop constraint lightning_meetings_activity_check,
  add constraint lightning_meetings_activity_check check(activity in ('food','coffee','fitness','run','pc','walk','movie','study','popup','other'));

create function app_private.lightning_people(m app_private.lightning_meetings)
returns table(user_id uuid,role text)
language sql stable set search_path='' as $$
  select m.host,'HOST'
  union all
  select i.recipient,case when i.status='ACCEPTED' then 'CONFIRMED' else 'CANDIDATE' end
  from app_private.lightning_invitations i
  where i.meeting_id=m.id and app_private.met_in_group(m.host,i.recipient,m.group_id)
    and (i.status='ACCEPTED' or (i.status='INVITED' and m.respond_by>app_private.clock()
      and app_private.lightning_status(m) in ('PENDING','CONFIRMED')))
$$;

create function app_private.lightning_photo_visible(viewer uuid,target uuid) returns boolean
language sql stable set search_path='' as $$
  select exists(select 1 from app_private.lightning_meetings m
    where (m.host=viewer or exists(select 1 from app_private.lightning_invitations i
      where i.recipient=viewer and i.meeting_id=m.id and i.status in ('INVITED','ACCEPTED')))
      and m.status not in ('CANCELLED','EXPIRED') and m.starts_at>app_private.clock()-interval '7 days'
      and (viewer=m.host or app_private.met_in_group(viewer,m.host,m.group_id))
      and app_private.met_in_group(viewer,target,m.group_id)
      and exists(select 1 from app_private.lightning_people(m) p where p.user_id=target)
      and exists(select 1 from app_private.lightning_people(m) p where p.user_id=viewer))
$$;

create or replace function public.can_read_profile(uid uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select auth.uid() is not null and (auth.uid()=uid or app_private.visible_person(auth.uid(),uid)
    or (app_private.can_discover(auth.uid()) and app_private.met(auth.uid(),uid))
    or app_private.lightning_photo_visible(auth.uid(),uid))
$$;

create function app_private.lightning_roster(uid uuid,m app_private.lightning_meetings) returns jsonb
language sql stable set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',p.user_id,'role',p.role,'photo',f.photo_path,'nickname',f.nickname)
    order by case p.role when 'HOST' then 0 when 'CONFIRMED' then 1 else 2 end,f.nickname,p.user_id),'[]')
  from app_private.lightning_people(m) p join public.profiles f using(user_id)
  where p.user_id=m.host or p.user_id=uid
    or (exists(select 1 from app_private.lightning_people(m) a where a.user_id=uid)
      and app_private.met_in_group(uid,p.user_id,m.group_id))
$$;

revoke execute on function app_private.lightning_people(app_private.lightning_meetings),
  app_private.lightning_photo_visible(uuid,uuid),app_private.lightning_roster(uuid,app_private.lightning_meetings)
  from public,anon,authenticated;

create or replace function app_private.lightning_card(uid uuid,m app_private.lightning_meetings) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('id',m.id,'version',m.version,'status',app_private.lightning_status(m),'host',m.host=uid,
    'hostName',p.nickname,'participants',app_private.lightning_roster(uid,m),'activity',m.activity,'venueId',m.venue_id,'venue',m.venue,'address',m.address,'note',m.note,'cost',m.cost,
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

create function app_private.lightning_schedule(body jsonb,t timestamptz)
returns table(start_time timestamptz,cutoff timestamptz,note text)
language plpgsql stable set search_path='' as $$
begin
  start_time:=case body->>'preset'
    when 'now' then t+interval '20 min' when '30min' then t+interval '30 min'
    when 'hour' then t+interval '1 hour'
    when 'tonight' then (date_trunc('day',t at time zone 'Asia/Seoul')+interval '19 hours') at time zone 'Asia/Seoul'
    when 'custom' then (body->>'startsAt')::timestamptz end;
  cutoff:=coalesce((body->>'respondBy')::timestamptz,least(start_time-interval '5 minutes',t+interval '24 hours'));
  note:=nullif(trim(body->>'note'),'');
  if start_time is null or start_time<t+interval '15 min' or start_time>t+interval '7 days'
    or cutoff<t+interval '5 min' or cutoff>=start_time or cutoff>t+interval '24 hours' then
    raise exception '시작 시간과 응답 마감을 확인해 주세요. 응답 시간은 최소 5분, 최대 24시간이에요.';
  end if;
  if note is not null and (length(note)>80 or note ~ '[[:cntrl:]@/]|[0-9]{3}|[0-9]+[[:space:]-]*[가-힣]?호'
    or note ~* '(http|카톡|텔레그램|연락처|인스타|집주소)') then raise exception '한 줄 설명에 연락처나 개인 주소를 입력할 수 없어요.'; end if;
  return next;
end $$;
revoke execute on function app_private.lightning_schedule(jsonb,timestamptz) from public,anon,authenticated;

create or replace function public.lightning_write(action text,body jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); mid uuid:=(body->>'id')::uuid; gid uuid; recipients uuid[]; requested uuid;
  t timestamptz; start_time timestamptz; cutoff timestamptz; raw_note text; notice_user uuid;
  m app_private.lightning_meetings; venue_row app_private.lightning_venues; response text; old_status text; new_status text;
begin
  if uid is null or not app_private.active(uid) then raise exception '가입 및 인증을 완료해 주세요.'; end if;
  if length(body::text)>2000 then raise exception '입력 범위를 확인해 주세요.'; end if;
  perform app_private.limit_action(uid,'lightning_write',12);
  perform pg_advisory_xact_lock_shared(21437,1);
  if not app_private.active(uid) then raise exception '가입 및 인증을 완료해 주세요.'; end if;
  if action='create' then perform pg_advisory_xact_lock(hashtextextended(uid::text,21463)); end if;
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
    t:=case when app_private.mock() then app_private.clock() else clock_timestamp() end;
    if m.id is null or app_private.lightning_card(uid,m) is null then raise exception '이 번개약속을 이용할 수 없어요.'; end if;
    if m.version is distinct from (body->>'version')::int then raise exception '약속이 바뀌었어요. 최신 내용을 확인해 주세요.'; end if;
    old_status:=app_private.lightning_status(m);
    if old_status not in ('PENDING','CONFIRMED') and (old_status,action)<>('COMPLETED','complete') then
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
    select schedule.start_time,schedule.cutoff,schedule.note into start_time,cutoff,raw_note
    from app_private.lightning_schedule(body,t) schedule;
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
      update app_private.lightning_invitations i set status=case when app_private.met_in_group(uid,i.recipient,gid)
        and not exists(select 1 from app_private.lightning_invitations j where j.meeting_id=m.id and j.recipient<>i.recipient
          and j.status in ('INVITED','ACCEPTED') and app_private.pair_blocked(i.recipient,j.recipient))
        then 'INVITED' else 'EXPIRED' end,updated_at=t
        where i.meeting_id=m.id and i.status in ('INVITED','ACCEPTED');
    end if;
    for notice_user in select i.recipient from app_private.lightning_invitations i where i.meeting_id=m.id and i.status='INVITED' loop
      perform app_private.lightning_notice(m,notice_user,uid,action,case when action='create' then '새 초대가 왔어요' else '약속 내용이 바뀌었어요' end);
    end loop;
  elsif action='cancel' then
    if m.host<>uid or t>=m.starts_at then raise exception '약속 시작 전 개설자만 취소할 수 있어요.'; end if;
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
    if action='accept' then
      for notice_user in select i.recipient from app_private.lightning_invitations i
        where i.meeting_id=m.id and i.status='ACCEPTED' and i.recipient<>uid loop
        perform app_private.lightning_notice(m,notice_user,uid,'participant:'||uid,'새 참석자가 합류했어요');
      end loop;
    end if;
    if new_status='CONFIRMED' and old_status<>'CONFIRMED' then
      perform app_private.lightning_notice(m,uid,m.host,'confirmed','약속이 성립했어요');
    end if;
  elsif action='complete' then
    if old_status not in ('CONFIRMED','COMPLETED') or t<m.starts_at or t>m.starts_at+interval '7 days'
      or (uid<>m.host and not exists(select 1 from app_private.lightning_invitations i
        where i.meeting_id=m.id and i.recipient=uid and i.status='ACCEPTED')) then
      raise exception '참석자가 약속 시간 이후에 만남을 확인할 수 있어요.';
    end if;
    insert into app_private.lightning_attendance values(m.id,uid,t) on conflict do nothing;
    if old_status='CONFIRMED' and exists(select 1 from app_private.lightning_attendance a where a.meeting_id=m.id and a.user_id=m.host)
      and exists(select 1 from app_private.lightning_attendance a join app_private.lightning_invitations i
        on i.meeting_id=a.meeting_id and i.recipient=a.user_id and i.status='ACCEPTED'
        where a.meeting_id=m.id and app_private.met_in_group(m.host,a.user_id,m.group_id)) then
      update app_private.lightning_meetings set status='COMPLETED' where id=m.id returning * into m;
      perform app_private.event(uid,'lightning_completed',m.id);
      for notice_user in select i.recipient from app_private.lightning_invitations i
        where i.meeting_id=m.id and i.status='ACCEPTED' loop
        perform app_private.lightning_notice(m,notice_user,m.host,'completed','만남이 완료됐어요');
      end loop;
    end if;
  else raise exception '지원하지 않는 요청이에요.';
  end if;
  return app_private.lightning_card(uid,m);
end $$;

-- A new block clears the unsafe participant from a future meeting permanently.
create function app_private.lightning_block() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  update app_private.lightning_invitations i set status='EXPIRED',updated_at=app_private.clock()
  from app_private.lightning_meetings m
  where m.id=i.meeting_id and m.starts_at>app_private.clock() and m.status in ('PENDING','CONFIRMED')
    and i.status in ('INVITED','ACCEPTED')
    and ((m.host=new.blocker and i.recipient=new.blocked) or (m.host=new.blocked and i.recipient=new.blocker)
      or (i.recipient=new.blocked and exists(select 1 from app_private.lightning_invitations j
        where j.meeting_id=m.id and j.recipient=new.blocker and j.status='ACCEPTED')));
  return new;
end $$;
revoke execute on function app_private.lightning_block() from public,anon,authenticated;
create trigger block_lightning_participants after insert on public.user_blocks
  for each row execute function app_private.lightning_block();
