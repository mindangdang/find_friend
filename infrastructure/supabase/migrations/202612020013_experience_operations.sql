create table app_private.content_operators (
  user_id uuid primary key references auth.users on delete cascade
);
create table app_private.content_audit (
  id bigint generated always as identity primary key,
  actor uuid references auth.users on delete set null,
  action text not null,
  activity_id uuid references app_private.activities on delete set null,
  old_status text,
  new_status text,
  created_at timestamptz not null default now()
);
create table app_private.content_jobs (
  id uuid primary key default gen_random_uuid(),
  source_id text not null references app_private.content_sources,
  slot date not null,
  status text not null default 'PENDING' check(status in ('PENDING','RUNNING','RETRY','DONE','FAILED')),
  attempt int not null default 0 check(attempt between 0 and 3),
  ready_at timestamptz not null default now(),
  lease_until timestamptz,
  imported int not null default 0,
  failure text check(failure in ('FETCH','FORMAT','BUDGET','LEASE_EXPIRED','PROVIDER_DISABLED')),
  unique(source_id,slot)
);
create index content_jobs_ready on app_private.content_jobs(ready_at,lease_until) where status in ('PENDING','RETRY','RUNNING');
alter table app_private.content_sources add column daily_cap int not null default 1 check(daily_cap between 1 and 100);
alter table app_private.content_sources add constraint content_fixture_source check(not fixture or id='local-fixture');

create function app_private.can_operate_content(uid uuid) returns boolean language sql stable set search_path='' as $$
  select app_private.active(uid) and (app_private.is_admin(uid) or exists(select 1 from app_private.content_operators where user_id=uid))
$$;
create function app_private.official_content_url(uri text, approved_host text) returns boolean
language sql immutable set search_path='' as $$
  select coalesce(substring(uri from '^https://([a-z0-9.-]+)(/|$)')=approved_host and length(uri)<=500,false)
$$;

create function public.content_operation(action text, body jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); privileged boolean; page_offset int:=coalesce((body->>'offset')::int,0); since_at timestamptz;
begin
  privileged:=app_private.active(uid) and app_private.is_admin(uid);
  if action='access' then return jsonb_build_object('allowed',app_private.can_operate_content(uid),'super',privileged); end if;
  if not app_private.can_operate_content(uid) then raise exception '콘텐츠 운영 권한이 필요해요.'; end if;
  perform app_private.limit_action(uid,'content_operation_read',45);
  if page_offset not between 0 and 500 then raise exception '페이지 범위를 확인해 주세요.'; end if;
  case action
    when 'queue' then
      return (select coalesce(jsonb_agg(app_private.activity_card(a,uid) order by a.updated_at desc,a.id),'[]'::jsonb) from (
        select * from app_private.activities where (body->>'status' is null or status=body->>'status')
          and (source_id<>'local-fixture' or app_private.mock()) order by updated_at desc,id limit 25 offset page_offset) a);
    when 'reports' then
      return (select coalesce(jsonb_agg(jsonb_build_object('id',r.activity_id,'title',r.title,'count',r.total) order by r.total desc),'[]'::jsonb)
        from (select a.id as activity_id,a.title,count(*) as total from app_private.content_reports r join app_private.activities a on a.id=r.activity_id
          group by a.id,a.title order by total desc,a.id limit 25 offset page_offset) r);
    when 'sources' then
      return (select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'title',s.title,'license',s.license,'enabled',s.enabled,
        'host',s.official_host,'fixture',s.fixture,'cap',s.daily_cap) order by s.id),'[]'::jsonb) from app_private.content_sources s
        where not s.fixture or app_private.mock());
    when 'jobs' then
      return (select coalesce(jsonb_agg(to_jsonb(j) - 'lease_until' order by j.slot desc,j.id),'[]'::jsonb) from (
        select * from app_private.content_jobs order by slot desc,id limit 25 offset page_offset) j);
    when 'flags' then
      if not privileged then raise exception '최고관리자만 설정을 확인할 수 있어요.'; end if;
      return (select jsonb_object_agg(name,enabled) from app_private.experience_flags);
    when 'metrics' then
      if not privileged then raise exception '최고관리자만 지표를 확인할 수 있어요.'; end if;
      since_at:=date_trunc('month',app_private.clock() at time zone 'Asia/Seoul') at time zone 'Asia/Seoul';
      return jsonb_build_object('from',since_at,'mode',case when app_private.mock() then 'local' else 'live' end,
        'repeatOfflineUsers',(select count(distinct x.user_id) from (
          select c.user_id,m.group_id from public.meeting_checkins c join public.meetings m on (m.id,m.version)=(c.meeting_id,c.version)
          where c.status='CHECKED_IN' and m.verified_at>=since_at and m.verified_at<since_at+interval '1 month'
            and not exists(select 1 from public.identity_verifications i where i.user_id=c.user_id and i.provider='mock')
          group by c.user_id,m.group_id having count(distinct m.id)>=2) x),
        'events',(select coalesce(jsonb_object_agg(x.event,x.total),'{}'::jsonb) from (
          select a.event,count(*) as total from public.audit_logs a
          where a.created_at>=since_at and a.actor is not null
            and not exists(select 1 from public.identity_verifications i where i.user_id=a.actor and i.provider='mock')
          group by a.event) x));
    else raise exception '지원하지 않는 운영 조회입니다.';
  end case;
end $$;

create function public.content_operation_write(action text, body jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); aid uuid:=(body->>'id')::uuid; a app_private.activities; s app_private.content_sources;
  next_status text; old_status text; t timestamptz:=app_private.clock(); doc jsonb;
begin
  if not app_private.can_operate_content(uid) then raise exception '콘텐츠 운영 권한이 필요해요.'; end if;
  if length(body::text)>8500 then raise exception '편집 내용을 확인해 주세요.'; end if;
  perform app_private.limit_action(uid,'content_operation_write',40);
  if action='flag' then
    if not app_private.is_admin(uid) or body->'confirmed' is distinct from 'true'::jsonb
      or jsonb_typeof(body->'enabled') is distinct from 'boolean' then raise exception '최고관리자 확인이 필요해요.'; end if;
    update app_private.experience_flags set enabled=(body->>'enabled')::boolean where name=body->>'name';
    if not found then raise exception '설정을 찾을 수 없어요.'; end if;
    insert into app_private.content_audit(actor,action) values(uid,'flag:'||(body->>'name')||':'||(body->>'enabled'));
    return jsonb_build_object('ok',true);
  end if;
  if action='draft' then
    doc:=body->'activity';
    if aid is null then
      aid:=gen_random_uuid();
    else
      select * into a from app_private.activities where id=aid for update;
      if not found then raise exception '콘텐츠를 찾을 수 없어요.'; end if;
    end if;
    old_status:=a.status;
    if old_status is not null and old_status not in ('DRAFT','INGESTED','NEEDS_REVIEW') then
      raise exception '검토가 끝난 콘텐츠는 게시를 중단한 뒤 편집해 주세요.'; end if;
    if old_status is not null and body->>'revision' is distinct from a.updated_at::text then
      raise exception '다른 곳에서 내용이 바뀌었어요. 새로 불러온 뒤 편집해 주세요.'; end if;
    select * into s from app_private.content_sources where id=coalesce(a.source_id,doc->>'sourceId','editorial') and enabled
      and (not fixture or app_private.mock());
    if s.id is null then raise exception '사용할 수 있는 출처를 골라 주세요.'; end if;
    insert into app_private.activities(id,source_id,external_id,kind,status,title,summary,category,region,place,address,public_point,
      source_url,booking_url,starts_at,ends_at,hours,cost_min,cost_max,duration_min,indoors,reservation,steps,supplies,roles,alternative,
      first_meeting_tip,safety,image_key,featured,updated_at)
    values(aid,s.id,coalesce(a.external_id,aid::text),doc->>'kind','NEEDS_REVIEW',trim(doc->>'title'),trim(doc->>'summary'),doc->>'category',
      doc->>'region',doc->>'place',doc->>'address',
      case when doc->>'lat' is not null and doc->>'lon' is not null
        and (doc->>'lat')::numeric between 37.42 and 37.71 and (doc->>'lon')::numeric between 126.75 and 127.19
        then app_private.points((doc->>'lon')::double precision,(doc->>'lat')::double precision) end,
      doc->>'sourceUrl',doc->>'bookingUrl',(doc->>'startsAt')::timestamptz,(doc->>'endsAt')::timestamptz,doc->>'hours',
      coalesce((doc->>'costMin')::int,0),coalesce((doc->>'costMax')::int,0),coalesce((doc->>'duration')::int,60),
      coalesce((doc->>'indoors')::boolean,false),coalesce((doc->>'reservation')::boolean,false),
      array(select jsonb_array_elements_text(coalesce(doc->'steps','[]'::jsonb))),
      array(select jsonb_array_elements_text(coalesce(doc->'supplies','[]'::jsonb))),
      array(select jsonb_array_elements_text(coalesce(doc->'roles','[]'::jsonb))),
      doc->>'alternative',doc->>'firstMeetingTip',doc->>'safety',doc->>'image',coalesce((doc->>'featured')::boolean,false),clock_timestamp())
    on conflict(id) do update set kind=excluded.kind,status='NEEDS_REVIEW',title=excluded.title,summary=excluded.summary,category=excluded.category,
      region=excluded.region,place=excluded.place,address=excluded.address,public_point=excluded.public_point,source_url=excluded.source_url,
      booking_url=excluded.booking_url,starts_at=excluded.starts_at,ends_at=excluded.ends_at,hours=excluded.hours,cost_min=excluded.cost_min,
      cost_max=excluded.cost_max,duration_min=excluded.duration_min,indoors=excluded.indoors,reservation=excluded.reservation,steps=excluded.steps,
      supplies=excluded.supplies,roles=excluded.roles,alternative=excluded.alternative,first_meeting_tip=excluded.first_meeting_tip,
      safety=excluded.safety,image_key=excluded.image_key,featured=excluded.featured,updated_at=excluded.updated_at;
    next_status:='NEEDS_REVIEW';
  else
    select * into a from app_private.activities where id=aid for update;
    if not found then raise exception '콘텐츠를 찾을 수 없어요.'; end if;
    old_status:=a.status;
    if body->'confirmed' is distinct from 'true'::jsonb then raise exception '변경을 확인해 주세요.'; end if;
    select * into s from app_private.content_sources where id=a.source_id and enabled and (not fixture or app_private.mock());
    next_status:=case
      when action='verify' and old_status in ('NEEDS_REVIEW','INGESTED') and s.id is not null and
        (a.kind='ACTIVITY_RECIPE' or (s.fixture or app_private.official_content_url(a.source_url,s.official_host))
          and a.ends_at>t and a.starts_at is not null and a.public_point is not null and a.hours is not null
          and (a.booking_url is null or s.fixture or app_private.official_content_url(a.booking_url,s.official_host))) then 'VERIFIED'
      when action='publish' and old_status='VERIFIED' and s.id is not null and (a.kind='ACTIVITY_RECIPE' or a.ends_at>t) then 'PUBLISHED'
      when action='review' and old_status in ('VERIFIED','PUBLISHED') then 'NEEDS_REVIEW'
      when action='cancel' and a.kind='EVENT' and old_status in ('VERIFIED','PUBLISHED') then 'CANCELLED'
      when action='archive' and old_status in ('EXPIRED','CANCELLED','DRAFT','NEEDS_REVIEW') then 'ARCHIVED' end;
    if action in ('feature','unfeature') and old_status='PUBLISHED' then
      next_status:=old_status;
      update app_private.activities set featured=action='feature',updated_at=clock_timestamp() where id=aid;
    elsif next_status is null then raise exception '현재 상태에서 이 변경을 할 수 없어요. 출처와 필수 정보를 확인해 주세요.';
    else
      update app_private.activities set status=next_status,verified_at=case when next_status='VERIFIED' then t
        when next_status='NEEDS_REVIEW' then null else verified_at end,
        published_at=case when next_status='PUBLISHED' then t else published_at end,updated_at=clock_timestamp() where id=aid;
    end if;
  end if;
  insert into app_private.content_audit(actor,action,activity_id,old_status,new_status) values(uid,action,aid,old_status,next_status);
  return jsonb_build_object('id',aid,'ok',true);
end $$;

create function public.content_operation_item(activity_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid();
begin
  if not app_private.can_operate_content(uid) then raise exception '콘텐츠 운영 권한이 필요해요.'; end if;
  perform app_private.limit_action(uid,'content_operation_read',45);
  return (select app_private.activity_card(a,uid)||jsonb_build_object('sourceId',a.source_id,'revision',a.updated_at::text,
    'lat',extensions.st_y(a.public_point::extensions.geometry),'lon',extensions.st_x(a.public_point::extensions.geometry))
    from app_private.activities a where a.id=activity_id and (a.source_id<>'local-fixture' or app_private.mock()));
end $$;

-- One paid fetch slot per explicitly approved source per Seoul day. Previews never auto-publish.
create function public.claim_content_jobs() returns jsonb language plpgsql security definer set search_path='' as $$
declare t timestamptz:=clock_timestamp(); result jsonb;
begin
  insert into app_private.content_jobs(source_id,slot)
    select s.id,(t at time zone 'Asia/Seoul')::date from app_private.content_sources s
    where s.enabled and (s.official_host is not null or s.fixture and app_private.mock())
    on conflict do nothing;
  update app_private.content_jobs set status='FAILED',failure='LEASE_EXPIRED',lease_until=null
    where status='RUNNING' and lease_until<=t and attempt>=3;
  with due as (
    select j.id from app_private.content_jobs j join app_private.content_sources s on s.id=j.source_id
    where j.status in ('PENDING','RETRY','RUNNING') and j.attempt<3 and j.ready_at<=t and coalesce(j.lease_until,t)<=t
      and s.enabled and (not s.fixture or app_private.mock())
    order by j.ready_at,j.id limit 4 for update of j skip locked
  ), leased as (
    update app_private.content_jobs j set status='RUNNING',attempt=j.attempt+1,lease_until=t+interval '5 minutes'
    from due where j.id=due.id returning j.*
  ) select coalesce(jsonb_agg(jsonb_build_object('id',l.id,'attempt',l.attempt,'sourceId',s.id,'host',s.official_host,
    'fixture',s.fixture,'cap',s.daily_cap) order by l.id),'[]'::jsonb)
    into result from leased l join app_private.content_sources s on s.id=l.source_id;
  return result;
end $$;

create function public.finish_content_job(job_id uuid, job_attempt int, candidates jsonb, failure_code text default null) returns boolean
language plpgsql security definer set search_path='' as $$
declare j app_private.content_jobs; s app_private.content_sources; t timestamptz:=clock_timestamp(); n int:=0;
begin
  select * into j from app_private.content_jobs where id=job_id and attempt=job_attempt and status='RUNNING' and lease_until>t for update;
  if not found then return false; end if;
  select * into s from app_private.content_sources where id=j.source_id and enabled;
  if s.id is null or (s.fixture and not app_private.mock()) then failure_code:='FETCH'; end if;
  if failure_code is null and (jsonb_typeof(candidates) is distinct from 'array' or length(candidates::text)>100000) then failure_code:='FORMAT'; end if;
  if failure_code is null and jsonb_array_length(candidates)>s.daily_cap then failure_code:='BUDGET'; end if;
  if failure_code is null then
    insert into app_private.activities(source_id,external_id,kind,status,title,summary,category,region,place,starts_at,ends_at,
      source_url,hours,cost_min,cost_max,duration_min,updated_at)
    select s.id,v.external_id,'EVENT','INGESTED',v.title,v.summary,v.category,v.region,v.place,v.starts_at,v.ends_at,
      v.source_url,v.hours,v.cost_min,v.cost_max,v.duration_min,t
    from jsonb_to_recordset(candidates) as v(external_id text,title text,summary text,category text,region text,place text,
      starts_at timestamptz,ends_at timestamptz,source_url text,hours text,cost_min int,cost_max int,duration_min int)
    where (app_private.official_content_url(v.source_url,s.official_host) or s.fixture and v.source_url like 'https://example.invalid/%')
      and v.ends_at>t
    on conflict(source_id,external_id) do nothing;
    get diagnostics n=row_count;
  end if;
  update app_private.content_jobs set status=case when failure_code is null then 'DONE' when attempt<3 then 'RETRY' else 'FAILED' end,
    failure=failure_code,lease_until=null,ready_at=t+attempt*interval '15 minutes',imported=n where id=job_id;
  return failure_code is null;
exception when data_exception or check_violation or not_null_violation then
  update app_private.content_jobs set status=case when attempt<3 then 'RETRY' else 'FAILED' end,
    failure='FORMAT',lease_until=null,ready_at=t+attempt*interval '15 minutes' where id=job_id and attempt=job_attempt;
  return false;
end $$;

alter table app_private.content_operators enable row level security;
alter table app_private.content_audit enable row level security;
alter table app_private.content_jobs enable row level security;
revoke execute on function app_private.can_operate_content(uuid),app_private.official_content_url(text,text) from public,anon,authenticated;
revoke execute on function public.content_operation(text,jsonb),public.content_operation_write(text,jsonb),public.content_operation_item(uuid) from public,anon;
grant execute on function public.content_operation(text,jsonb),public.content_operation_write(text,jsonb),public.content_operation_item(uuid) to authenticated;
revoke execute on function public.claim_content_jobs(),public.finish_content_job(uuid,int,jsonb,text) from public,anon,authenticated;
grant execute on function public.claim_content_jobs(),public.finish_content_job(uuid,int,jsonb,text) to service_role;
