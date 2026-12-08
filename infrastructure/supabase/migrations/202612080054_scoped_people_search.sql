-- Explicit, per-community consent. Existing program preview and group membership remain unchanged.
create table app_private.discovery_preview_consent (
  scope text not null check(scope in ('program','community')),
  context_id uuid not null,
  uid uuid not null references public.profiles on delete cascade,
  primary key(scope,context_id,uid)
);
alter table app_private.discovery_preview_consent enable row level security;
revoke all on app_private.discovery_preview_consent from public,anon,authenticated;

create function app_private.community_preview_open(gid uuid) returns boolean
language sql stable set search_path='' as $$
  select app_private.open_group(gid) and app_private.recruitment_opted_in(gid)
    and exists(select 1 from app_private.group_recruitment_settings r join public.groups g on g.id=r.group_id
      where r.group_id=gid and r.status='OPEN' and app_private.recruitment_manager(gid,g.creator)
        and app_private.recruitment_slots(gid,null)>0)
$$;

create or replace function app_private.experience_preview(cid uuid, viewer uuid, who uuid) returns boolean
language sql stable set search_path='' as $$
  select app_private.experience_pair(viewer,who) and exists(
    select 1 from app_private.experience_cohorts c join app_private.experience_members m on m.cohort=c.id
    join app_private.experience_programs p on p.id=c.program and app_private.v82_partner_public(p.partner) and (not p.fixture or app_private.mock())
    where c.id=cid and c.status not in ('CANCELLED','DRAFT')
      and m.uid=who and m.preview and m.agreed=c.version and m.state='CONFIRMED' and c.experiment<>'A'
      and (exists(select 1 from app_private.experience_members self where self.cohort=c.id and self.uid=viewer
          and self.agreed=c.version and app_private.experience_state(self) in ('OFFERED','WAITING_TERMS','PAYMENT_PENDING','CONFIRMED'))
        or (c.status='RECRUITING' and app_private.clock()>=c.opens_at and c.closes_at>app_private.clock() and app_private.experience_public(c)
          and exists(select 1 from app_private.discovery_preview_consent
            where (scope,context_id,uid)=('program',cid,who)))))
$$;

create or replace function app_private.v82_people_scope(viewer uuid,target uuid,scope text,sid uuid) returns boolean
language sql stable set search_path='' as $$
  select case scope
    when 'program' then app_private.experience_preview(sid,viewer,target)
    when 'attended' then app_private.experience_shared(sid,viewer,target) and exists(
      select 1 from app_private.experience_sessions s join app_private.experience_cohorts c on c.id=s.cohort
      join app_private.experience_programs p on p.id=c.program and app_private.v82_partner_public(p.partner)
      join app_private.experience_members m on m.cohort=c.id and m.uid=target and m.preview and m.agreed=c.version
      where s.id=sid and c.experiment<>'A')
    else app_private.experience_pair(viewer,target) and case scope
      when 'global' then app_private.v7_pair(viewer,target)
        and exists(select 1 from app_private.v7_preferences where user_id=target and discoverable)
      when 'friends' then app_private.v7_met(viewer,target)
      when 'community' then app_private.member(target,sid) and
        ((app_private.member(viewer,sid) and app_private.open_group(sid)
            and exists(select 1 from app_private.v7_preferences where user_id=target and discoverable))
          or (app_private.community_preview_open(sid)
            and (app_private.member(viewer,sid) or
              app_private.recruitment_viewer_state(sid,viewer,null,null,false,false,true)='eligible')
            and exists(select 1 from app_private.discovery_preview_consent
              where (scope,context_id,uid)=('community',sid,target))))
      else false end
    end
$$;

create function public.discovery_preview(action text,body jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare who uuid:=auth.uid(); sid uuid:=(body->>'id')::uuid; context_scope text:=body->>'scope'; allowed boolean;
begin
  if not coalesce(app_private.active(who),false) or sid is null or context_scope not in ('program','community')
    or context_scope is null then raise exception '공개 범위를 확인해 주세요.'; end if;
  if action='set' then
    perform app_private.lock_state();
    perform app_private.limit_action(who,'discovery_preview',30);
    if body->'enabled'='false'::jsonb then
      delete from app_private.discovery_preview_consent where (scope,context_id,uid)=(context_scope,sid,who);
    elsif body->'enabled'='true'::jsonb then
      allowed:=case context_scope when 'program' then exists(
        select 1 from app_private.experience_cohorts c join app_private.experience_members m on m.cohort=c.id
        where c.id=sid and m.uid=who and m.preview and m.state='CONFIRMED' and m.agreed=c.version
          and c.experiment<>'A' and c.status='RECRUITING' and app_private.clock()>=c.opens_at and c.closes_at>app_private.clock() and app_private.experience_public(c))
        else app_private.member(who,sid) and app_private.community_preview_open(sid) end;
      if not allowed then raise exception '현재 공개 모집 중인 모임의 확정 참가 정보만 공개할 수 있어요.'; end if;
      insert into app_private.discovery_preview_consent values(context_scope,sid,who) on conflict do nothing;
    else
      raise exception '공개 설정을 확인해 주세요.';
    end if;
  elsif action='status' then
    return to_jsonb(case context_scope when 'community' then app_private.member(who,sid) and
      app_private.community_preview_open(sid) else false end);
  elsif action is distinct from 'get' then
    raise exception '공개 요청을 확인해 주세요.';
  end if;
  return to_jsonb(exists(select 1 from app_private.discovery_preview_consent
    where (scope,context_id,uid)=(context_scope,sid,who)));
end $$;
revoke all on function public.discovery_preview(text,jsonb) from public,anon,authenticated;
grant execute on function public.discovery_preview(text,jsonb) to authenticated;

-- Withdrawal of the original program consent or membership also revokes the narrower public grant.
create function app_private.revoke_discovery_preview() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if tg_table_name='experience_members' then
    if tg_op='DELETE' or not new.preview or new.state<>'CONFIRMED' or new.agreed is distinct from old.agreed then
      delete from app_private.discovery_preview_consent where (scope,context_id,uid)=('program',old.cohort,old.uid);
    end if;
  elsif tg_op='DELETE' or new.left_at is not null then
    delete from app_private.discovery_preview_consent where (scope,context_id,uid)=('community',old.group_id,old.user_id);
  end if;
  return null;
end $$;
create trigger program_preview_withdrawal after update of preview,state,agreed or delete
  on app_private.experience_members for each row execute function app_private.revoke_discovery_preview();
create trigger community_preview_withdrawal after update of left_at or delete
  on public.group_members for each row execute function app_private.revoke_discovery_preview();

create function app_private.people_candidate_ids(viewer uuid, scope_name text, context_id uuid)
returns table(uid uuid) language sql stable set search_path='' as $$
  -- A current route in both directions is necessary for v7_pair to be ready.
  -- The full policy still checks location revisions, preferences, distance, and both block lists.
  select t.to_id from public.transit_time_cache t
  join public.transit_time_cache reverse on (reverse.from_id,reverse.to_id)=(t.to_id,t.from_id)
  join app_private.v7_preferences p on p.user_id=t.to_id and p.discoverable
  join public.private_user_data me on me.user_id=viewer
  join public.private_user_data them on them.user_id=t.to_id
  cross join lateral (select (app_private.clock() at time zone 'Asia/Seoul')::date as today) d
  where scope_name='global' and t.from_id=viewer
    and t.provider=case when app_private.mock() then 'mock' else 'kakao' end and reverse.provider=t.provider
    and t.expires_at>app_private.clock() and reverse.expires_at>app_private.clock()
    and t.minutes is not null and reverse.minutes is not null
    and t.route_status<>'NO_ROUTE' and reverse.route_status<>'NO_ROUTE'
    and abs(extract(year from age(d.today,me.birth_date))-extract(year from age(d.today,them.birth_date)))
      <=least(me.age_tolerance,them.age_tolerance)
  union all select peer from app_private.v82_saved_people where scope_name='saved' and owner=viewer
  union all select m.uid from app_private.experience_members m where scope_name='program'
    and m.cohort=context_id and m.preview and m.state='CONFIRMED'
  union all select a.uid from app_private.experience_attendance a where scope_name='attended'
    and a.session=context_id and a.source='HOST'
  union all select user_id from public.group_members where scope_name='community' and group_id=context_id and left_at is null
  union all select (item->>'id')::uuid from jsonb_array_elements(app_private.v7_friend_list(viewer)) item where scope_name='friends'
$$;

create or replace function app_private.v82_person(viewer uuid,target uuid,scope text) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('id',p.user_id,'nickname',p.nickname,'photo',p.photo_path,'region',p.region,'bio',p.bio,
    'age',case when v.show_age then app_private.age(p.user_id) end,
    'lifestyle',app_private.lifestyle_public(viewer,target),
    'minutes',case when scope='global' then app_private.minutes(viewer,p.user_id) end,
    'interests',coalesce((select jsonb_agg(i.label order by i.label) from public.user_interests u
      join public.interests i on i.id=u.interest_id where u.user_id=p.user_id),'[]'),
    'common',coalesce((select jsonb_agg(i.label order by i.label) from public.user_interests u
      join public.user_interests me on me.interest_id=u.interest_id and me.user_id=viewer
      join public.interests i on i.id=u.interest_id where u.user_id=p.user_id),'[]'),
    'direct',coalesce((select jsonb_agg(x order by x) from unnest(v.direct_purpose) x
      where app_private.v82_direct_allowed(viewer,p.user_id,x)),'[]'),
    'group',coalesce(v7.discoverable,false) and (scope in ('global','saved') or app_private.v7_pair(viewer,p.user_id)) and
      (coalesce(v7.other_activities,false) or exists(select 1 from app_private.v7_offers(viewer,p.user_id,null,null,3))),
    'met',app_private.v7_met(viewer,p.user_id),
    'saved',exists(select 1 from app_private.v82_saved_people where owner=viewer and peer=p.user_id and exists(
      select 1 from app_private.v7_preferences where user_id=p.user_id and discoverable)))
  from public.profiles p left join app_private.v82_preferences v on v.uid=p.user_id
  left join app_private.v7_preferences v7 on v7.user_id=p.user_id where p.user_id=target
$$;

create or replace function public.v82_people(action text,body jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare who uuid:=auth.uid(); sid uuid:=(body->>'scopeId')::uuid; target uuid:=(body->>'person')::uuid;
  scope_name text:=coalesce(body->>'scope','global'); pref app_private.v82_preferences;
  min_age int:=(body->>'minAge')::int; max_age int:=(body->>'maxAge')::int; max_minutes int:=(body->>'maxMinutes')::int;
  filter_region text:=app_private.intent_normalize(coalesce(body->>'region',''));
  page_ids uuid[]:='{}'; candidate uuid; passed int:=0;
  purpose text:=body->>'purpose'; active_only boolean:=coalesce(body->'activeOnly'='true'::jsonb,false); words text[]; offset_rows int:=coalesce((body->>'offset')::int,0);
begin
  if not coalesce(app_private.active(who),false) then raise exception '가입 및 인증을 완료해 주세요.'; end if;
  if jsonb_typeof(body) is distinct from 'object' or length(body::text)>2000
    or scope_name not in ('global','friends','community','program','attended','saved')
    or offset_rows not between 0 and 990 or min_age not between 19 and 120 or max_age not between 19 and 120
    or min_age>max_age or max_minutes not between 5 and 120 then raise exception '검색 조건을 확인해 주세요.'; end if;
  if action in ('settings','save_settings') then
    if action='save_settings' then
      perform app_private.lock_state();
      perform app_private.limit_action(who,'v82_people_settings',30);
      if jsonb_typeof(body->'direct') is distinct from 'array'
        or jsonb_typeof(body->'showAge') is distinct from 'boolean'
        or jsonb_typeof(body->'aggregateAge') is distinct from 'boolean'
        or jsonb_typeof(body->'aggregateGender') is distinct from 'boolean' then raise exception '공개 설정을 확인해 주세요.'; end if;
      insert into app_private.v82_preferences values(who,
        array(select distinct x from jsonb_array_elements_text(body->'direct') x where x is not null),
        (body->>'showAge')::boolean,(body->>'aggregateAge')::boolean,(body->>'aggregateGender')::boolean)
        on conflict(uid) do update set direct_purpose=excluded.direct_purpose,show_age=excluded.show_age,
          aggregate_age=excluded.aggregate_age,aggregate_gender=excluded.aggregate_gender;
    end if;
    select * into pref from app_private.v82_preferences where uid=who;
    return jsonb_build_object('direct',coalesce(pref.direct_purpose,'{}'),
      'showAge',coalesce(pref.show_age,false),'aggregateAge',coalesce(pref.aggregate_age,false),
      'aggregateGender',coalesce(pref.aggregate_gender,false));
  end if;
  if action='save' then
    perform app_private.lock_state();
    perform app_private.limit_action(who,'v82_people_save',50);
    if body->'enabled'='true'::jsonb then
      if app_private.v82_people_scope(who,target,'global',null) is distinct from true then
        raise exception '전체 탐색에 공개된 사람만 저장할 수 있어요.';
      end if;
      if (select count(*) from app_private.v82_saved_people where owner=who)>=100
        and not exists(select 1 from app_private.v82_saved_people where owner=who and peer=target) then
        raise exception '저장한 사람은 최대 100명까지 볼 수 있어요.';
      end if;
      insert into app_private.v82_saved_people values(who,target) on conflict do nothing;
    elsif body->'enabled'='false'::jsonb then
      delete from app_private.v82_saved_people where owner=who and peer=target;
    else raise exception '저장 요청을 확인해 주세요.'; end if;
    return 'true';
  end if;
  if action<>'search' or action is null then raise exception '사람 검색 요청을 확인해 주세요.'; end if;
  if target=who then return '[]'; end if;
  perform app_private.limit_action(who,'v82_people_search',100);
  words:=array(select distinct token from regexp_split_to_table(lower(left(coalesce(body->>'query',''),120)),
    '[^[:alnum:]가-힣]+') token where length(token)>=2 limit 12);
  -- Walk the ordered, inexpensive candidates until a full page passes the authoritative policy.
  -- Ranking never depends on a hidden attribute. A rejected row cannot consume a page slot.
  for candidate in
    with documents as materialized (
      select p.user_id,p.nickname,case when cardinality(words)>0 then lower(concat_ws(' ',p.nickname,p.bio,p.region,
        (select string_agg(i.label,' ') from public.user_interests ui join public.interests i on i.id=ui.interest_id
         where ui.user_id=p.user_id))) end as document
      from app_private.people_candidate_ids(who,scope_name,sid) t join public.profiles p on p.user_id=t.uid
      left join app_private.v82_preferences v on v.uid=p.user_id
      where (target is null or target=p.user_id) and p.user_id<>who
        and (filter_region='' or app_private.intent_normalize(p.region)=filter_region)
        and (min_age is null and max_age is null or v.show_age and app_private.age(p.user_id)
          between coalesce(min_age,19) and coalesce(max_age,120))
    ), matches as (
      select d.user_id,d.nickname,(select count(*) from unnest(words) w where strpos(d.document,w)>0) rank
      from documents d
    )
    select user_id from matches where cardinality(words)=0 or rank>0 order by rank desc,nickname,user_id
  loop
    if not coalesce(app_private.v82_people_scope(who,candidate,
        case when scope_name='saved' then 'global' else scope_name end,sid),false) then continue; end if;
    if active_only and not (scope_name='program' and exists(
      select 1 from app_private.experience_attendance a join app_private.experience_sessions s on s.id=a.session
      where s.cohort=sid and a.uid=candidate and a.source='HOST' and s.ends_at<=app_private.clock()
        and s.ends_at>app_private.clock()-interval '30 days')
      or scope_name='community' and exists(
        select 1 from public.meetings m join public.meeting_checkins k on k.meeting_id=m.id and k.version=m.version
        where m.group_id=sid and k.user_id=candidate and k.status='CHECKED_IN'
          and m.status in ('VERIFIED','CLOSED') and m.closed_at<=app_private.clock()
          and m.starts_at>app_private.clock()-interval '30 days')) then continue; end if;
    if max_minutes is not null and coalesce(app_private.minutes(who,candidate)>max_minutes,true) then continue; end if;
    if purpose is not null and not (coalesce(app_private.v82_direct_allowed(who,candidate,purpose),false)
      or exists(select 1 from app_private.v7_offers(who,candidate,null,purpose,3))) then continue; end if;
    passed:=passed+1;
    if passed<=offset_rows then continue; end if;
    page_ids:=array_append(page_ids,candidate);
    exit when cardinality(page_ids)=30;
  end loop;
  return coalesce((select jsonb_agg(app_private.v82_person(who,id,scope_name) order by position)
    from unnest(page_ids) with ordinality as page(id,position)),'[]');
end $$;
