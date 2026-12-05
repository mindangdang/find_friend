-- Discovery and application share the same eligibility checks. Browsing additionally permits E.
create function app_private.recruitment_viewer_state(gid uuid,uid uuid,intent uuid,criteria jsonb,
  approved boolean,with_reservations boolean,read_only boolean) returns text
language plpgsql stable set search_path='' as $$
declare g public.groups; config app_private.group_recruitment_settings; routes text; members uuid[];
begin
  select * into g from public.groups where id=gid;
  select * into config from app_private.group_recruitment_settings where group_id=gid;
  if g.id is null or not app_private.active(uid) or not (app_private.receptive(uid) or (read_only and app_private.can_discover(uid)))
    or exists(select 1 from public.group_members m where m.group_id=gid and m.user_id=uid)
    or config.group_id is null then return 'unavailable'; end if;
  if exists(select 1 from public.group_members m where m.group_id=gid and m.left_at is null
    and (not app_private.active(m.user_id) or app_private.discovery_blocked(uid,m.user_id)
      or not app_private.ages_compatible(uid,m.user_id))) then return 'unavailable'; end if;
  if config.status<>'OPEN' or g.status in ('EXPIRED','DISBANDED')
    or (g.first_verified_at is null and g.deadline<=app_private.clock())
    or not coalesce(app_private.recruitment_manager(gid,g.creator),false)
    or not app_private.recruitment_opted_in(gid)
    or app_private.recruitment_slots(gid,case when approved then uid end)<=0 then return 'closed'; end if;
  if not approved and exists(select 1 from public.group_invitations i where i.group_id=gid and i.invitee=uid)
    then return 'unavailable'; end if;
  members:=case when with_reservations then app_private.intent_group_members(gid,uid)
    else app_private.recruitment_members(gid,uid) end;
  select case when bool_or(state in ('unavailable','too_far')) then 'unavailable'
    when bool_or(state='checking') then 'checking' else 'eligible' end into routes
    from app_private.recruitment_pair_states(members);
  if routes<>'eligible' then return routes; end if;
  if not app_private.recruitment_activity_match(gid,uid,intent,criteria,with_reservations) then return 'unavailable'; end if;
  return routes;
end $$;

create or replace function app_private.recruitment_state(gid uuid,uid uuid,intent uuid,criteria jsonb,
  approved boolean default false,with_reservations boolean default false) returns text
language sql stable set search_path='' as $$
  select app_private.recruitment_viewer_state(gid,uid,intent,criteria,approved,with_reservations,false)
$$;

create or replace function app_private.group_route_authorized(q app_private.group_route_requests) returns boolean
language sql stable set search_path='' as $$
  select app_private.group_route_authorized_v61(q) or (
    q.expires_at>now() and app_private.active(q.owner_id) and (app_private.receptive(q.owner_id) or app_private.can_discover(q.owner_id))
    and exists(select 1 from app_private.group_recruitment_settings r join public.groups g on g.id=r.group_id
      where r.group_id=q.group_id and r.status='OPEN'
        and g.status not in ('EXPIRED','DISBANDED')
        and (g.deadline is null or g.deadline>app_private.clock() or g.first_verified_at is not null)
        and app_private.recruitment_manager(g.id,g.creator)
        and app_private.recruitment_opted_in(g.id)
        and not app_private.member(q.owner_id,g.id)
        and app_private.recruitment_slots(g.id,q.owner_id)>0
        and (q.from_id=q.owner_id or app_private.member(q.from_id,g.id))
        and (q.to_id=q.owner_id or app_private.member(q.to_id,g.id))
        and not exists(select 1 from public.group_members m where m.group_id=g.id and m.left_at is null
          and (app_private.discovery_blocked(q.owner_id,m.user_id) or not app_private.ages_compatible(q.owner_id,m.user_id)))))
$$;

create function app_private.recruitment_refresh(gid uuid,applicant uuid,intent uuid,criteria jsonb,approved boolean,read_only boolean) returns text
language plpgsql set search_path='' as $$
declare current_state text; members uuid[];
begin
  current_state:=app_private.recruitment_viewer_state(gid,applicant,intent,criteria,approved,false,read_only);
  if current_state<>'checking' then return current_state; end if;
  members:=app_private.recruitment_members(gid,applicant);
  if app_private.mock() then
    with pairs as (
      select a,b from app_private.recruitment_pair_states(members) where state='checking'
    ), directions as (
      select a,b from pairs union all select b,a from pairs
    )
    insert into public.transit_time_cache as c(from_id,to_id,from_revision,to_revision,minutes,expires_at,provider)
    select x.user_id,y.user_id,x.revision,y.revision,
      least(135,12+round(extensions.st_distance(x.point,y.point)/440)::int+mod(get_byte(uuid_send(y.user_id),15)::int,12)),
      app_private.clock()+interval '365 days','mock'
    from directions d join public.user_locations x on x.user_id=d.a join public.user_locations y on y.user_id=d.b
    on conflict(from_id,to_id) do update set from_revision=excluded.from_revision,to_revision=excluded.to_revision,
      minutes=excluded.minutes,expires_at=excluded.expires_at,provider='mock',route_status='OK',checked_at=now()
    where (c.from_revision,c.to_revision,c.provider) is distinct from (excluded.from_revision,excluded.to_revision,excluded.provider)
      or c.expires_at<=app_private.clock();
    return app_private.recruitment_viewer_state(gid,applicant,intent,criteria,approved,false,read_only);
  end if;
  delete from app_private.group_route_requests where owner_id=applicant and expires_at<=now();
  if (select count(*) from (
    select from_id,to_id from app_private.group_route_requests where owner_id=applicant
    union select a,b from app_private.recruitment_pair_states(members) where state='checking'
  ) active_requests)>30 then return 'checking'; end if;
  insert into app_private.group_route_requests(owner_id,from_id,to_id,group_id,expires_at)
    select applicant,a,b,gid,now()+interval '30 minutes' from app_private.recruitment_pair_states(members) where state='checking'
    on conflict(owner_id,from_id,to_id) do update set group_id=excluded.group_id,expires_at=excluded.expires_at
      where app_private.group_route_requests.group_id is distinct from excluded.group_id;
  return 'checking';
end $$;

create or replace function app_private.recruitment_page(uid uuid,criteria jsonb,activity text,page_offset integer,page_size integer)
returns jsonb language plpgsql set search_path='' as $$
declare answer jsonb; window_size int:=page_size; waiting uuid[];
begin
  if not (app_private.receptive(uid) or app_private.can_discover(uid)) then
    return jsonb_build_object('groups','[]'::jsonb,'checking',false,'nextCursor',null);
  end if;
  if page_offset=0 then
    insert into public.audit_logs(actor,event,created_at) values(uid,'recruitment_discovery',app_private.clock()) on conflict do nothing;
    if not exists(select 1 from public.group_invitations i where i.invitee=uid and i.status='PENDING') then
      insert into public.audit_logs(actor,event,created_at)
        values(uid,'recruitment_discovery_without_invites',app_private.clock()) on conflict do nothing;
    end if;
  end if;
  with candidates as materialized (
    select r.group_id gid,r.updated_at,
      case when criteria is not null then cardinality(array(
        select unnest(app_private.intent_keys(criteria->'activities')) intersect select unnest(coalesce(p.activity_keys,r.activity_ids))))
        else 0 end common_activity,
      hashtextextended(r.group_id::text||uid::text,(app_private.clock() at time zone 'UTC')::date-'2000-01-01'::date) rotation
    from app_private.group_recruitment_settings r join public.groups g on g.id=r.group_id
    left join app_private.intent_group_plans p on p.group_id=r.group_id
    where r.status='OPEN' and (activity is null or activity=any(coalesce(p.activity_keys,r.activity_ids)))
      and (criteria is null or app_private.intent_keys(criteria->'activities')&&coalesce(p.activity_keys,r.activity_ids))
      and g.status not in ('EXPIRED','DISBANDED')
      and (g.deadline is null or g.deadline>app_private.clock() or g.first_verified_at is not null)
    order by common_activity desc,rotation,gid offset page_offset limit window_size+1
  ), qualified as materialized (
    select c.*,app_private.recruitment_viewer_state(gid,uid,null,criteria,false,false,true) state
    from candidates c order by common_activity desc,rotation,gid limit window_size
  ), page as (
    select q.gid,q.rotation,q.common_activity,q.updated_at,
      8*q.common_activity + 2*app_private.recruitment_slots(q.gid)
      + case when q.updated_at>app_private.clock()-interval '7 days' then 1 else 0 end
      + coalesce((select (180-avg(app_private.minutes(uid,m.user_id)))/90.0
        from public.group_members m where m.group_id=q.gid and m.left_at is null),0)
      + coalesce((select (180-max(app_private.minutes(uid,m.user_id)))/180.0
        from public.group_members m where m.group_id=q.gid and m.left_at is null),0)
      + least(3,(select count(distinct own.interest_id) from public.group_members m
        join public.user_interests theirs on theirs.user_id=m.user_id
        join public.user_interests own on (own.interest_id,own.user_id)=(theirs.interest_id,uid)
        where m.group_id=q.gid and m.left_at is null))
      + case when criteria->>'frequency'=coalesce(r.frequency,p.search->>'frequency') then 2 else 0 end as score
    from qualified q join app_private.group_recruitment_settings r on r.group_id=q.gid
    left join app_private.intent_group_plans p on p.group_id=q.gid
    where q.state='eligible'
  )
  select jsonb_build_object('groups',coalesce((select jsonb_agg(app_private.recruitment_card(uid,gid,criteria)
      order by score desc,rotation,gid) from page),'[]'::jsonb),
      'checking',exists(select 1 from qualified where state='checking'),
      'nextCursor',case when (select count(*) from candidates)>window_size and page_offset+window_size<=480
        then (page_offset+window_size)::text end),
    array(select gid from qualified where state='checking' order by rotation,gid limit 2)
  into answer,waiting;
  if cardinality(waiting)>0 then
    perform pg_advisory_xact_lock(hashtextextended(uid::text,21521));
    perform app_private.recruitment_refresh(gid,uid,null,criteria,false,true) from unnest(waiting) gid;
  end if;
  return answer;
end $$;

create or replace function public.group_recruitment(action text,body jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); gid uuid; aid uuid; iid uuid; expected text[]; ids text[]; a app_private.group_join_applications;
  config app_private.group_recruitment_settings; application jsonb; criteria jsonb; state text; next_status text; msg text;
  area text; frequency text; allowed boolean; activity text; page_offset int; page_size int; t timestamptz;
begin
  if uid is null or not app_private.active(uid) then raise exception '가입 및 인증을 완료해 주세요.'; end if;
  expected:=case action
    when 'list' then array['activityId','criteria','cursor','limit']
    when 'detail' then array['groupId','criteria']
    when 'summary' then '{}'::text[]
    when 'mine' then '{}'::text[]
    when 'manage' then array['groupId']
    when 'consent' then array['groupId','agreed']
    when 'settings' then array['groupId','status','activityIds','area','frequency']
    when 'apply' then array['groupId','intentId','criteria','message']
    when 'withdraw' then array['applicationId']
    when 'review' then array['applicationId','decision']
    when 'refresh' then array['groupId','criteria','applicationId'] end;
  if expected is null or jsonb_typeof(body) is distinct from 'object' or length(body::text)>8500
    or body-expected<>'{}' then raise exception '모집 요청을 확인해 주세요.'; end if;
  if (body->'criteria') is not null and body->'criteria'<>'null' then
    criteria:=app_private.intent_search_input(body->'criteria');
  end if;
  gid:=(body->>'groupId')::uuid;
  aid:=(body->>'applicationId')::uuid;
  iid:=(body->>'intentId')::uuid;
  if action in ('detail','manage','consent','settings','apply','refresh') and gid is null
    or action in ('withdraw','review') and aid is null then raise exception '모임과 신청을 확인해 주세요.'; end if;

  if action in ('list','detail','mine','manage','summary') then
    perform pg_advisory_xact_lock_shared(21437,1);
    perform app_private.limit_action(uid,'recruitment_read',90);
  else
    -- Same gate as direct group invitations. No reservation or membership can change during validation.
    perform app_private.lock_state();
    perform app_private.limit_action(uid,'recruitment_'||action,case action when 'apply' then 5 when 'review' then 12 else 24 end);
    if not app_private.active(uid) then raise exception '가입 및 인증을 완료해 주세요.'; end if;
  end if;
  t:=app_private.clock();

  if action='list' then
    page_offset:=coalesce((body->>'cursor')::int,0);
    page_size:=coalesce((body->>'limit')::int,12);
    activity:=body->>'activityId';
    if page_offset not between 0 and 480 or page_size not between 1 and 20
      or (body?'cursor' and jsonb_typeof(body->'cursor') not in ('null','string'))
      or (body?'limit' and jsonb_typeof(body->'limit')<>'number')
      or (activity is not null and not exists(select 1 from app_private.intent_activities c where c.id=activity and c.active))
      then raise exception '모집 검색 조건을 확인해 주세요.'; end if;
    return app_private.recruitment_page(uid,criteria,activity,page_offset,page_size);
  elsif action='summary' then
    return jsonb_build_object(
      'pending', (select count(*) from app_private.group_join_applications request
        join public.groups g on g.id=request.group_id
        where g.creator=uid and request.state='PENDING' and request.resolved_at is null and request.expires_at>t
          and app_private.recruitment_manager(g.id,uid)
          and app_private.recruitment_application_status(request)='PENDING'),
      'openGroupIds', (select coalesce(jsonb_agg(r.group_id order by r.group_id),'[]'::jsonb)
        from public.group_members member join app_private.group_recruitment_settings r on r.group_id=member.group_id
        join public.groups g on g.id=r.group_id
        where member.user_id=uid and member.left_at is null and r.status='OPEN'
          and g.status not in ('EXPIRED','DISBANDED')
          and (g.first_verified_at is not null or g.deadline>t)
          and app_private.recruitment_manager(g.id,g.creator) and app_private.recruitment_opted_in(g.id)
          and app_private.recruitment_slots(g.id)>0));
  elsif action='mine' then
    return (select coalesce(jsonb_agg(app_private.recruitment_application(r,uid,false) order by r.created_at desc,r.id),'[]')
      from (select * from app_private.group_join_applications where applicant_id=uid order by created_at desc,id limit 40) r);
  elsif action='detail' then
    select * into a from app_private.group_join_applications r where r.group_id=gid and r.applicant_id=uid
      order by r.created_at desc,r.id limit 1;
    state:=app_private.recruitment_application_status(a);
    if state in ('PENDING','APPROVED') then
      state:=app_private.recruitment_state(gid,uid,a.intent_id,coalesce(a.criteria,criteria),state='APPROVED');
    else
      state:=app_private.recruitment_viewer_state(gid,uid,null,criteria,false,false,true);
    end if;
    if a.id is not null then application:=app_private.recruitment_application(a,uid,false); end if;
    if state='eligible' and a.approved_at is null then
      insert into public.audit_logs(actor,event,entity,created_at) values(uid,'recruitment_detail',gid,t) on conflict do nothing;
    end if;
    return jsonb_build_object('group',case when state='eligible' then app_private.recruitment_card(uid,gid,criteria) end,
      'state',case when state='closed' and a.id is null then 'unavailable' else state end,'application',application);
  elsif action='manage' then
    if not app_private.member(uid,gid) then raise exception '모임 구성원만 이용할 수 있어요.'; end if;
    select * into config from app_private.group_recruitment_settings where group_id=gid;
    allowed:=app_private.recruitment_manager(gid,uid);
    return jsonb_build_object('canManage',allowed,
      'consent',exists(select 1 from app_private.group_recruitment_consent c join public.group_members m
        using(group_id,user_id,joined_at) where c.group_id=gid and c.user_id=uid and m.left_at is null),
      'consentCount',(select count(*) from app_private.group_recruitment_consent c join public.group_members m
        using(group_id,user_id,joined_at) where c.group_id=gid and m.left_at is null and app_private.active(m.user_id)),
      'memberCount',app_private.member_count(gid),'status',coalesce(config.status,'CLOSED'),
      'activityIds',coalesce(config.activity_ids,'{}'),'area',config.area,'frequency',config.frequency,
      'applications',case when allowed then (select coalesce(jsonb_agg(app_private.recruitment_application(r,uid,true)
        order by r.created_at desc,r.id),'[]')
        from (select * from app_private.group_join_applications where group_id=gid
          order by created_at desc,id limit 40) r) else '[]'::jsonb end);
  elsif action='consent' then
    if not app_private.member(uid,gid) or jsonb_typeof(body->'agreed') is distinct from 'boolean'
      then raise exception '구성원과 공개 동의 설정을 확인해 주세요.'; end if;
    if (body->>'agreed')::boolean then
      insert into app_private.group_recruitment_consent(group_id,user_id,joined_at)
        select group_id,user_id,joined_at from public.group_members where group_id=gid and user_id=uid and left_at is null
      on conflict(group_id,user_id) do update set joined_at=excluded.joined_at;
    else
      delete from app_private.group_recruitment_consent where group_id=gid and user_id=uid;
      update app_private.group_recruitment_settings set status='PAUSED',updated_at=t where group_id=gid and status='OPEN';
    end if;
    return jsonb_build_object('id',gid);
  elsif action='settings' then
    if not app_private.recruitment_manager(gid,uid) then raise exception '모집 설정을 변경할 수 없어요.'; end if;
    select * into config from app_private.group_recruitment_settings where group_id=gid;
    next_status:=body->>'status';
    area:=case when body?'area' then nullif(btrim(body->>'area'),'') else config.area end;
    frequency:=case when body?'frequency' then body->>'frequency' else config.frequency end;
    if next_status is null or next_status not in ('OPEN','PAUSED','CLOSED')
      or (area is not null and (length(area)>30 or area!~'^[가-힣]{2,12}([ ][가-힣]{2,12}){0,2}$'
        or area!~'(구|시|군|도|생활권)$'))
      or (frequency is not null and frequency not in ('once','occasionally','weekly','several_weekly','undecided'))
      or (body?'activityIds' and jsonb_typeof(body->'activityIds') is distinct from 'array')
      then raise exception '모집 설정을 확인해 주세요.'; end if;
    if body?'activityIds' then
      if jsonb_array_length(body->'activityIds')>5 or exists(select 1 from jsonb_array_elements(body->'activityIds') v
        where jsonb_typeof(v)<>'string' or not exists(select 1 from app_private.intent_activities c
          where c.id=v#>>'{}' and c.active)) then raise exception '모집 활동을 확인해 주세요.'; end if;
      select array(select distinct value from jsonb_array_elements_text(body->'activityIds') order by value) into ids;
    else
      ids:=coalesce(config.activity_ids,'{}');
    end if;
    if next_status='OPEN' and (not app_private.recruitment_opted_in(gid)
      or not exists(select 1 from public.groups g where g.id=gid and g.status not in ('EXPIRED','DISBANDED')
        and (g.deadline is null or g.deadline>t or g.first_verified_at is not null)))
      then raise exception '활동 중인 모든 구성원이 공개에 동의하면 모집을 시작할 수 있어요.'; end if;
    insert into app_private.group_recruitment_settings(group_id,status,activity_ids,area,frequency,updated_at)
      values(gid,next_status,ids,area,frequency,t)
    on conflict(group_id) do update set status=excluded.status,activity_ids=excluded.activity_ids,
      area=excluded.area,frequency=excluded.frequency,updated_at=excluded.updated_at
    where (group_recruitment_settings.status,group_recruitment_settings.activity_ids,group_recruitment_settings.area,
      group_recruitment_settings.frequency) is distinct from (excluded.status,excluded.activity_ids,excluded.area,excluded.frequency);
    if next_status='CLOSED' then
      -- This group can have more pending applications than one maintenance batch.
      for a in select r.* from app_private.group_join_applications r where r.group_id=gid and r.state='PENDING'
        and r.resolved_at is null order by r.id
      loop
        state:=app_private.recruitment_application_status(a);
        if state<>'JOINED' then perform app_private.recruitment_resolve(a,case when state='EXPIRED' then state else 'INVALIDATED' end); end if;
      end loop;
    end if;
    return jsonb_build_object('id',gid);
  elsif action='refresh' then
    if aid is not null then
      select * into a from app_private.group_join_applications r where r.id=aid and r.group_id=gid;
      if a.id is null or not app_private.recruitment_manager(gid,uid) or
        app_private.recruitment_application_status(a) not in ('PENDING','APPROVED')
        then return jsonb_build_object('state','unavailable'); end if;
    else
      select * into a from app_private.group_join_applications r where r.group_id=gid and r.applicant_id=uid
        and r.state='PENDING' and r.resolved_at is null order by r.created_at desc,r.id limit 1;
    end if;
    state:=app_private.recruitment_refresh(gid,coalesce(a.applicant_id,uid),a.intent_id,coalesce(a.criteria,criteria),a.approved_at is not null,a.id is null);
    return jsonb_build_object('state',state);
  elsif action='apply' then
    if body?'message' and jsonb_typeof(body->'message') not in ('string','null')
      then raise exception '참여 이유를 확인해 주세요.'; end if;
    msg:=nullif(trim(body->>'message'),'');
    if msg is not null and (length(msg)>120 or app_private.recruitment_safe_text(msg) is null)
      then raise exception '연락처나 자세한 주소 없이 120자 이내로 작성해 주세요.'; end if;
    perform app_private.recruitment_maintenance(null,uid);
    select * into a from app_private.group_join_applications r where r.group_id=gid and r.applicant_id=uid
      and r.state='PENDING' and r.resolved_at is null;
    if found then return app_private.recruitment_application(a,uid,false); end if;
    if (select count(*) from app_private.group_join_applications r where r.applicant_id=uid
      and r.state='PENDING' and r.resolved_at is null)>=3 then raise exception '검토 중인 신청은 최대 3건까지 가능해요.'; end if;
    if exists(select 1 from app_private.group_join_applications r where r.group_id=gid and r.applicant_id=uid
      and ((r.state='DECLINED' and r.resolved_at>t-interval '7 days') or r.created_at>t-interval '24 hours'))
      then raise exception '같은 모임에 다시 신청하려면 조금 더 기다려 주세요.'; end if;
    state:=app_private.recruitment_state(gid,uid,iid,criteria);
    if state='checking' then raise exception '이동 시간을 확인 중이에요. 확인이 끝난 뒤 다시 신청해 주세요.'; end if;
    if state<>'eligible' then raise exception '지금은 이 모임에 신청할 수 없어요.'; end if;
    insert into app_private.group_join_applications(group_id,applicant_id,intent_id,criteria,message,created_at,expires_at)
      values(gid,uid,iid,criteria,msg,t,t+interval '72 hours') returning * into a;
    perform app_private.recruitment_notice(a,'PENDING');
    perform app_private.event(uid,'recruitment_applied',a.id);
    return app_private.recruitment_application(a,uid,false);
  end if;

  select * into a from app_private.group_join_applications r where r.id=aid;
  if action='withdraw' then
    if a.id is null or a.applicant_id<>uid then raise exception '신청을 찾을 수 없어요.'; end if;
    if app_private.recruitment_application_status(a) in ('PENDING','APPROVED') then
      perform app_private.recruitment_resolve(a,'WITHDRAWN');
    end if;
  else
    if a.id is null or not app_private.recruitment_manager(a.group_id,uid) then raise exception '신청을 찾을 수 없어요.'; end if;
    if body->>'decision' is null or body->>'decision' not in ('approve','decline')
      then raise exception '신청에 대한 답변을 확인해 주세요.'; end if;
    state:=app_private.recruitment_application_status(a);
    if state in ('INVALIDATED','EXPIRED') and a.state='PENDING' then
      perform app_private.recruitment_resolve(a,state);
    elsif state='PENDING' and body->>'decision'='decline' then
      perform app_private.recruitment_resolve(a,'DECLINED');
      perform app_private.event(uid,'recruitment_declined',a.id);
    elsif state='PENDING' then
      state:=app_private.recruitment_state(a.group_id,a.applicant_id,a.intent_id,a.criteria,false,true);
      if state='checking' then raise exception '이동 시간을 확인 중이에요. 잠시 후 다시 확인해 주세요.'; end if;
      if state<>'eligible' then raise exception '현재 모임 참여 조건을 충족하지 않아요.'; end if;
      perform app_private.groups_action_v61(uid,'invite',jsonb_build_object('groupId',a.group_id,'userId',a.applicant_id));
      update app_private.group_join_applications set approved_at=t,expires_at=t+interval '72 hours' where id=a.id returning * into a;
      perform app_private.recruitment_notice(a,'APPROVED');
      perform app_private.event(uid,'recruitment_approved',a.id);
    end if;
  end if;
  select * into a from app_private.group_join_applications r where r.id=aid;
  return app_private.recruitment_application(a,uid,action='review');
exception when invalid_text_representation or numeric_value_out_of_range then
  raise exception '모집 요청을 확인해 주세요.';
end $$;

revoke execute on function app_private.recruitment_viewer_state(uuid,uuid,uuid,jsonb,boolean,boolean,boolean)
  from public,anon,authenticated,service_role;
revoke execute on function app_private.recruitment_refresh(uuid,uuid,uuid,jsonb,boolean,boolean)
  from public,anon,authenticated,service_role;
