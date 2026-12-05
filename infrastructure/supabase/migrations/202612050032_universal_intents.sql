create table app_private.intent_policies (
  purpose text not null, method text not null, enabled boolean not null, requires_travel boolean not null,
  primary key(purpose,method)
);
insert into app_private.intent_policies values
  ('friend','offline',true,true), ('hobby','offline',true,true), ('companion','offline',true,true),
  ('conversation','offline',true,true), ('study','offline',true,true), ('regular','offline',true,true),
  ('conversation','voice',false,false), ('hobby','online',false,false), ('study','online',false,false),
  ('dating','offline',false,true), ('paid_one_to_one','offline',false,true);

create table app_private.user_intents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles on delete cascade,
  title text not null check(length(title) between 1 and 60),
  description text not null default '' check(length(description)<=240),
  purpose text not null default 'friend',
  method text not null default 'offline',
  combination text not null check(combination in ('all','any')),
  timezone text not null,
  availability jsonb not null default '[]' check(jsonb_typeof(availability)='array' and jsonb_array_length(availability)<=6),
  schedule_condition text not null check(schedule_condition in ('unknown','flexible','preferred','required')),
  frequency text not null check(frequency in ('once','occasionally','weekly','several_weekly','undecided')),
  frequency_condition text not null check(frequency_condition in ('unknown','flexible','preferred','required')),
  duration_minutes int check(duration_minutes between 15 and 480),
  min_people int not null default 3 check(min_people between 3 and 6),
  max_people int not null default 6 check(max_people between min_people and 6),
  region text,
  budget_max int check(budget_max between 0 and 10000000),
  intensity int not null check(intensity between 1 and 3),
  scope text not null check(scope in ('private','new','met','all')),
  allow_similar boolean not null default false,
  open_to_category boolean not null default false,
  status text not null check(status in ('active','paused','draft','deleted')),
  starts_at timestamptz not null,
  expires_at timestamptz not null check(expires_at>starts_at),
  updated_at timestamptz not null,
  revision int not null default 1,
  legacy boolean not null default false,
  event_id uuid references app_private.activities on delete set null,
  foreign key(purpose,method) references app_private.intent_policies
);
create unique index one_legacy_intent on app_private.user_intents(user_id) where legacy;
create index user_intents_owner on app_private.user_intents(user_id,updated_at desc,id) where status<>'deleted';
create index user_intents_visible on app_private.user_intents(user_id,scope,expires_at) where status='active';
create index user_intents_expiry on app_private.user_intents(expires_at) where status='active';

create table app_private.user_intent_activities (
  intent_id uuid not null references app_private.user_intents on delete cascade,
  position int not null check(position between 1 and 5),
  activity_id text references app_private.intent_activities,
  custom_label text check(length(custom_label) between 2 and 45),
  primary key(intent_id,position),
  check(activity_id is not null or custom_label is not null)
);
create index user_intent_activity_lookup on app_private.user_intent_activities(activity_id,intent_id);
alter table app_private.intent_policies enable row level security;
alter table app_private.user_intents enable row level security;
alter table app_private.user_intent_activities enable row level security;
revoke all on app_private.intent_policies,app_private.user_intents,app_private.user_intent_activities from public,anon,authenticated;

create function app_private.legacy_intent_activity(value text) returns text
language sql immutable set search_path='' as $$
  select case value when 'food' then 'meal' when 'run' then 'running' else value end
$$;

create function app_private.migrate_legacy_intent(i app_private.meeting_intents) returns void
language plpgsql set search_path='' as $$
declare iid uuid; aid text:=app_private.legacy_intent_activity(i.activity);
begin
  insert into app_private.user_intents as u(user_id,title,combination,timezone,schedule_condition,frequency,frequency_condition,
    intensity,scope,status,starts_at,expires_at,updated_at,legacy)
  values(i.user_id,coalesce((select label from app_private.intent_activities where id=aid),i.activity),'all','Asia/Seoul','unknown',
    'undecided','unknown',i.intensity,i.scope,'active',i.starts_at,i.ends_at,i.updated_at,true)
  on conflict(user_id) where legacy do update set title=excluded.title,intensity=excluded.intensity,scope=excluded.scope,
    status='active',starts_at=excluded.starts_at,expires_at=excluded.expires_at,updated_at=excluded.updated_at,revision=u.revision+1
  where (u.title,u.intensity,u.scope,u.starts_at,u.expires_at,u.updated_at) is distinct from
    (excluded.title,excluded.intensity,excluded.scope,excluded.starts_at,excluded.expires_at,excluded.updated_at)
  returning id into iid;
  if iid is not null then
    insert into app_private.user_intent_activities(intent_id,position,activity_id) values(iid,1,aid)
    on conflict(intent_id,position) do update set activity_id=excluded.activity_id;
  end if;
end $$;

select app_private.migrate_legacy_intent(i) from app_private.meeting_intents i;

create function app_private.sync_legacy_intent() returns trigger
language plpgsql set search_path='' as $$
begin
  if tg_op='DELETE' then delete from app_private.user_intents where user_id=old.user_id and legacy;
  else
    if (select count(*) from app_private.user_intents i where i.user_id=new.user_id and not i.legacy
      and i.status='active' and i.expires_at>app_private.clock())>=5 then
      raise exception '공개 중인 만남 의사는 최대 5개예요.';
    end if;
    if (select count(*) from app_private.user_intents i where i.user_id=new.user_id and not i.legacy
      and i.status<>'deleted')>=20 then
      raise exception '만남 의사는 최대 20개 보관할 수 있어요.';
    end if;
    perform app_private.migrate_legacy_intent(new);
  end if;
  return null;
end $$;
create trigger sync_legacy_intent after insert or update or delete on app_private.meeting_intents
  for each row execute function app_private.sync_legacy_intent();
create trigger notify_universal_intent_revision after insert or update or delete on app_private.user_intents
  for each row execute function app_private.notify_intent_revision();

create function app_private.intent_terms(iid uuid) returns jsonb
language sql stable set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
    'id',coalesce(a.activity_id,app_private.intent_activity_id(a.custom_label)),
    'label',coalesce(a.custom_label,c.label),'custom',a.custom_label is not null)) order by a.position),'[]')
  from app_private.user_intent_activities a left join app_private.intent_activities c on c.id=a.activity_id
  where a.intent_id=iid
$$;

create function app_private.intent_display(i app_private.user_intents, owner boolean default false) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('id',i.id,'title',i.title,'description',i.description,'activities',app_private.intent_terms(i.id),
    'combination',i.combination,'purpose',i.purpose,'method',i.method,'frequency',i.frequency,
    'scheduleCondition',i.schedule_condition,'frequencyCondition',i.frequency_condition,'durationMinutes',i.duration_minutes,
    'minPeople',i.min_people,'maxPeople',i.max_people,'region',i.region,'budgetMax',i.budget_max,'intensity',i.intensity,
    'allowSimilar',i.allow_similar,'openToCategory',i.open_to_category,'startsAt',i.starts_at,'endsAt',i.expires_at)
  || case when owner then jsonb_build_object('scope',i.scope,'status',case when i.status='active' and i.expires_at<=app_private.clock()
    then 'expired' else i.status end,'availability',i.availability,'timezone',i.timezone,'eventId',i.event_id,'revision',i.revision)
    else '{}'::jsonb end
$$;

create function app_private.intent_audience(viewer uuid,target uuid,relationship text) returns boolean
language sql stable set search_path='' as $$
  select coalesce(case relationship when 'met' then app_private.met(viewer,target) and not app_private.discovery_blocked(viewer,target)
    when 'new' then app_private.can_discover(viewer) and app_private.receptive(target)
      and app_private.eligible(viewer,target) else false end,false)
$$;

create function app_private.intent_publishable(i app_private.user_intents,relationship text) returns boolean
language sql stable set search_path='' as $$
  select i.status='active' and i.expires_at>app_private.clock() and (i.scope='all' or i.scope=relationship)
    and exists(select 1 from app_private.intent_policies p where (p.purpose,p.method)=(i.purpose,i.method) and p.enabled)
$$;

create function app_private.intent_visible(viewer uuid,i app_private.user_intents,relationship text) returns boolean
language sql stable set search_path='' as $$
  select coalesce(app_private.intent_publishable(i,relationship) and app_private.intent_audience(viewer,i.user_id,relationship),false)
$$;

create function app_private.valid_intent_availability(slots jsonb,zone text) returns boolean
language plpgsql stable set search_path='' as $$
declare slot jsonb;
begin
  if not exists(select 1 from pg_catalog.pg_timezone_names where name=zone)
    or jsonb_typeof(slots) is distinct from 'array' or jsonb_array_length(slots)>6 then return false; end if;
  for slot in select value from jsonb_array_elements(slots) loop
    if jsonb_typeof(slot) is distinct from 'object' then return false; end if;
    if slot ? 'weekday' then
      if slot-array['weekday','startTime','endTime']<>'{}' or not coalesce(
        (slot->>'weekday')~'^[1-7]$' and (slot->>'startTime')~'^([01][0-9]|2[0-3]):[0-5][0-9]$'
        and (slot->>'endTime')~'^([01][0-9]|2[0-3]):[0-5][0-9]$'
        and (slot->>'startTime')::time<(slot->>'endTime')::time,false) then return false; end if;
    elsif slot-array['start','end']<>'{}' or not coalesce(
      (slot->>'start')~'^\d{4}-\d{2}-\d{2}T.*(Z|[+-]\d{2}:\d{2})$'
      and (slot->>'end')~'^\d{4}-\d{2}-\d{2}T.*(Z|[+-]\d{2}:\d{2})$'
      and (slot->>'start')::timestamptz<(slot->>'end')::timestamptz
      and (slot->>'end')::timestamptz-(slot->>'start')::timestamptz<=interval '7 days'
      and (slot->>'end')::timestamptz<app_private.clock()+interval '366 days',false)
      then return false;
    end if;
  end loop;
  return true;
exception when invalid_datetime_format or datetime_field_overflow then return false;
end $$;

-- Preserve the entered name while resolving approved exact aliases in matching.
create function app_private.parse_intent_terms(input jsonb,existing uuid default null) returns jsonb
language plpgsql stable set search_path='' as $$
declare term jsonb; aid text; label text; term_key text; seen text[]:='{}'; result jsonb:='[]';
begin
  if jsonb_typeof(input) is distinct from 'array' or jsonb_array_length(input) not between 1 and 5 then
    raise exception '함께할 활동을 1~5개 골라 주세요.'; end if;
  for term in select value from jsonb_array_elements(input) loop
    aid:=nullif(term->>'id',''); label:=nullif(btrim(term->>'label'),'');
    if jsonb_typeof(term) is distinct from 'object' or term-array['id','label']<>'{}'
      or (aid is null and label is null) or (label is not null and
        (length(label) not between 2 and 45 or label~'[[:cntrl:]]' or length(app_private.intent_normalize(label))<2))
      or (aid is not null and (label is not null or not exists(select 1 from app_private.intent_activities c where c.id=aid
        and (c.active or exists(select 1 from app_private.user_intent_activities a where a.intent_id=existing and a.activity_id=aid)))))
      then raise exception '활동 이름과 카탈로그 선택을 확인해 주세요.'; end if;
    term_key:=coalesce(aid,app_private.intent_activity_id(label),'custom:'||app_private.intent_normalize(label));
    if term_key=any(seen) then raise exception '같은 활동은 한 번만 넣어 주세요.'; end if;
    seen:=array_append(seen,term_key);
    result:=result||jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('id',aid,'label',label)));
  end loop;
  return result;
end $$;

create function public.universal_intent(action text, body jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); t timestamptz:=app_private.clock(); i app_private.user_intents;
  iid uuid; input jsonb; terms jsonb; zone text; slots jsonb; destination text; scope_value text;
  purpose_value text; method_value text; intensity_value int; state_value text; timer text;
  schedule_level text; frequency_level text; frequency_value text; duration_value int; min_size int; max_size int; budget_value int;
  expires timestamptz; event_value uuid; title_value text; notes text; existing_count int;
begin
  if uid is null or not app_private.active(uid) then raise exception '가입 및 인증을 완료해 주세요.'; end if;
  if jsonb_typeof(body) is distinct from 'object' or length(body::text)>6000 then raise exception '입력 항목을 확인해 주세요.'; end if;
  if action='list' then
    perform app_private.limit_action(uid,'universal_intent_list',60);
  else
    if action is null or action not in ('save','pause','reactivate','delete') then raise exception '지원하지 않는 요청이에요.'; end if;
    perform app_private.lock_state();
    perform app_private.limit_action(uid,'universal_intent_write',18);
    iid:=nullif(body->>'id','')::uuid;
    if iid is not null then
      select * into i from app_private.user_intents where id=iid and user_id=uid and status<>'deleted' for update;
      if not found then raise exception '수정할 수 있는 만남 의사가 없어요.'; end if;
      if (body->>'revision')::int is distinct from i.revision then raise exception '만남 의사가 변경됐어요. 새로 고침해 주세요.'; end if;
    elsif action<>'save' then raise exception '수정할 만남 의사를 선택해 주세요.';
    end if;
    if action='save' then
      input:=body->'input';
      if jsonb_typeof(input) is distinct from 'object' or input-array['title','description','purpose','method','combination','timezone',
        'availability','scheduleCondition','frequency','frequencyCondition','region','durationMinutes','minPeople','maxPeople','budgetMax',
        'intensity','scope','allowSimilar','openToCategory','status','publication','eventId','activities']<>'{}'
        then raise exception '입력 항목을 확인해 주세요.'; end if;
      terms:=app_private.parse_intent_terms(input->'activities',iid);
      zone:=coalesce(input->>'timezone','Asia/Seoul'); slots:=coalesce(input->'availability','[]');
      schedule_level:=coalesce(input->>'scheduleCondition','unknown');
      frequency_level:=coalesce(input->>'frequencyCondition','unknown');
      frequency_value:=coalesce(input->>'frequency','undecided');
      title_value:=btrim(input->>'title'); notes:=coalesce(btrim(input->>'description'),'');
      destination:=nullif(btrim(input->>'region'),''); purpose_value:=coalesce(input->>'purpose','friend');
      method_value:=coalesce(input->>'method','offline'); intensity_value:=coalesce((input->>'intensity')::int,2);
      state_value:=coalesce(input->>'status','draft'); scope_value:=coalesce(input->>'scope','private');
      duration_value:=(input->>'durationMinutes')::int; min_size:=coalesce((input->>'minPeople')::int,3);
      max_size:=coalesce((input->>'maxPeople')::int,6); budget_value:=(input->>'budgetMax')::int;
      timer:=coalesce(input->>'publication','fortnight'); event_value:=nullif(input->>'eventId','')::uuid;
      if not exists(select 1 from app_private.intent_policies where (purpose,method)=(purpose_value,method_value) and enabled)
        then raise exception '지금은 오프라인 친구 만남을 설정할 수 있어요.'; end if;
      if not app_private.valid_intent_availability(slots,zone)
        or not coalesce(length(title_value) between 1 and 60,false) or length(notes)>240
        or schedule_level not in ('unknown','flexible','preferred','required')
        or frequency_level not in ('unknown','flexible','preferred','required')
        or frequency_value not in ('once','occasionally','weekly','several_weekly','undecided')
        or (frequency_level in ('required','preferred') and frequency_value='undecided')
        or (schedule_level in ('required','preferred'))<>(jsonb_array_length(slots)>0)
        or (schedule_level='required' and not exists(select 1 from jsonb_array_elements(slots) v where v?'weekday' or (v->>'end')::timestamptz>t))
        or state_value not in ('active','draft','paused') or scope_value not in ('private','new','met','all')
        or coalesce(input->>'combination','all') not in ('all','any') or intensity_value not between 1 and 3
        or timer not in ('now','fortnight','month') or min_size not between 3 and 6 or max_size not between min_size and 6
        or (duration_value is not null and duration_value not between 15 and 480)
        or (budget_value is not null and budget_value not between 0 and 10000000)
        or length(destination)>30 or coalesce(destination~'[0-9@/]' or destination~'[[:cntrl:]]',false)
        or (event_value is not null and event_value is distinct from i.event_id and not exists(
          select 1 from app_private.activities a where a.id=event_value and app_private.activity_visible(a)))
        then raise exception '제목, 시간, 빈도, 인원과 공개 범위를 확인해 주세요.'; end if;
      expires:=t+case timer when 'now' then interval '2 hours' when 'month' then interval '30 days' else interval '14 days' end;
    else
      state_value:=case action when 'pause' then 'paused' when 'delete' then 'deleted' else 'active' end;
      scope_value:=i.scope;
      expires:=case action when 'reactivate' then t+
        case when i.expires_at-i.starts_at<=interval '2 hours' then interval '2 hours'
          when i.expires_at-i.starts_at>interval '14 days' then interval '30 days' else interval '14 days' end
        else i.expires_at end;
      if action='reactivate' and i.schedule_condition='required' and not exists(
        select 1 from jsonb_array_elements(i.availability) v where v?'weekday' or (v->>'end')::timestamptz>t)
        then raise exception '지난 필수 일정은 수정한 뒤 다시 공개해 주세요.'; end if;
    end if;
    if state_value='active' and scope_value='private' then state_value:='draft'; end if;
    if state_value='active' and scope_value in ('all','new') and not app_private.receptive(uid)
      then raise exception 'I 모드에서 초대를 받을 때 새 친구에게 공개할 수 있어요.'; end if;
    if state_value='active' then
      select count(*) into existing_count from app_private.user_intents
      where user_id=uid and status='active' and expires_at>t and id is distinct from iid;
      if existing_count>=5 then raise exception '공개 중인 만남 의사는 최대 5개예요.'; end if;
    end if;
    if iid is null and (select count(*) from app_private.user_intents where user_id=uid and status<>'deleted')>=20
      then raise exception '만남 의사는 최대 20개 보관할 수 있어요.'; end if;
    if action='save' then
      insert into app_private.user_intents as u(id,user_id,title,description,purpose,method,combination,timezone,availability,schedule_condition,
        frequency,frequency_condition,duration_minutes,min_people,max_people,region,budget_max,intensity,scope,allow_similar,open_to_category,
        status,starts_at,expires_at,updated_at,event_id)
      values(coalesce(iid,gen_random_uuid()),uid,title_value,notes,purpose_value,method_value,coalesce(input->>'combination','all'),zone,slots,
        schedule_level,frequency_value,frequency_level,duration_value,min_size,max_size,destination,budget_value,intensity_value,scope_value,
        coalesce((input->>'allowSimilar')::boolean,false),coalesce((input->>'openToCategory')::boolean,false),state_value,t,expires,t,event_value)
      on conflict(id) do update set title=excluded.title,description=excluded.description,purpose=excluded.purpose,method=excluded.method,
        combination=excluded.combination,timezone=excluded.timezone,availability=excluded.availability,schedule_condition=excluded.schedule_condition,
        frequency=excluded.frequency,frequency_condition=excluded.frequency_condition,duration_minutes=excluded.duration_minutes,
        min_people=excluded.min_people,max_people=excluded.max_people,region=excluded.region,budget_max=excluded.budget_max,
        intensity=excluded.intensity,scope=excluded.scope,allow_similar=excluded.allow_similar,open_to_category=excluded.open_to_category,
        status=excluded.status,starts_at=excluded.starts_at,expires_at=excluded.expires_at,updated_at=t,revision=u.revision+1,legacy=false,event_id=excluded.event_id
      returning id into iid;
      delete from app_private.user_intent_activities where intent_id=iid;
      insert into app_private.user_intent_activities(intent_id,activity_id,custom_label,position)
        select iid,value->>'id',value->>'label',position from jsonb_array_elements(terms) with ordinality as v(value,position);
    else
      update app_private.user_intents set legacy=false,status=state_value,expires_at=expires,
        starts_at=case when action='reactivate' then t else starts_at end,updated_at=t,revision=revision+1 where id=iid;
    end if;
    if i.legacy then delete from app_private.meeting_intents where user_id=uid; end if;
    if state_value='deleted' then delete from app_private.user_intents where id=iid; end if;
  end if;
  return jsonb_build_object('now',t,'intents',coalesce((select jsonb_agg(app_private.intent_display(u,true) order by u.updated_at desc,u.id)
    from app_private.user_intents u where user_id=uid and status<>'deleted'),'[]'));
exception when invalid_text_representation or numeric_value_out_of_range or invalid_parameter_value then
  raise exception '입력 항목을 확인해 주세요.';
end $$;

revoke execute on all functions in schema app_private from public,anon,authenticated;
revoke all on function public.universal_intent(text,jsonb) from public,anon,service_role;
grant execute on function public.universal_intent(text,jsonb) to authenticated;
