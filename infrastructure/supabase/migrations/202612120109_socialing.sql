-- Activity, date and consent belong to a single search, independently of friendships.
create table app_private.socialing_units (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null references public.profiles on delete cascade,
  partner uuid references public.profiles on delete cascade,
  paired boolean not null,
  activity text not null,
  district text not null check(district=any(array['종로구','중구','용산구','성동구','광진구','동대문구','중랑구','성북구','강북구','도봉구','노원구','은평구','서대문구','마포구','양천구','강서구','구로구','금천구','영등포구','동작구','관악구','서초구','강남구','송파구','강동구'])),
  purpose text not null check(purpose in ('friend','study','hobby','exercise','dating')),
  version int not null default 1,
  state text not null default 'PENDING' check(state in ('PENDING','ACCEPTED','WAITING','MATCHED','DECLINED','CANCELLED','EXPIRED')),
  token_hash bytea unique,
  expires_at timestamptz not null,
  joined_at timestamptz,
  created_at timestamptz not null default app_private.clock(),
  check(owner<>partner and (paired or partner is null))
);
create index socialing_owner on app_private.socialing_units(owner,created_at desc);
create index socialing_partner on app_private.socialing_units(partner,created_at desc) where partner is not null;
create index socialing_waiting on app_private.socialing_units(activity,district,purpose,joined_at,id) where state='WAITING';

create table app_private.socialing_preferences (
  unit uuid references app_private.socialing_units on delete cascade,
  uid uuid references public.profiles on delete cascade,
  version int not null,
  windows tstzmultirange not null,
  formats text[] not null,
  genders text[] not null,
  budget int not null check(budget between 0 and 200000),
  primary key(unit,uid)
);

create table app_private.socialing_matches (
  match uuid primary key references app_private.friend_group_matches on delete cascade,
  units uuid[] not null,
  activity text not null,
  district text not null,
  composition text not null check(composition in ('2+2','2+1+1','1+1+1+1')),
  windows tstzmultirange not null,
  latest_agreement timestamptz not null
);

alter table app_private.socialing_units enable row level security;
alter table app_private.socialing_preferences enable row level security;
alter table app_private.socialing_matches enable row level security;
revoke all on app_private.socialing_units,app_private.socialing_preferences,app_private.socialing_matches from public,anon,authenticated;

create function app_private.socialing_catalog()
returns table(id text,label text,minutes int,quorum int) language sql immutable set search_path='' as $$
  values ('boardgame','보드게임',90,3),('doubles','배드민턴·테니스 복식',60,4),
    ('bowling','볼링',60,3),('escape','방탈출',60,3),('food','맛집 탐방',90,3),
    ('running','러닝',60,3),('hiking','등산',120,3),('exhibit','전시 관람',90,3),
    ('cafe','카페',60,3),('study','독서·스터디',90,3),('career','직무 교류',60,3),('social','가벼운 친목',60,3)
$$;

create function app_private.socialing_open(who uuid,except_unit uuid default null) returns boolean
language sql stable set search_path='' as $$
  select exists(select 1 from app_private.socialing_units u
    where u.id is distinct from except_unit and who in (u.owner,u.partner)
      and u.state in ('PENDING','ACCEPTED','WAITING') and u.expires_at>app_private.clock())
$$;

create function app_private.socialing_available(who uuid) returns boolean language sql stable set search_path='' as $$
  select app_private.friend_match_profile(who) and app_private.v12_allowed(who,'matching')
    and not exists(select 1 from app_private.friend_group_queue where uid=who and state<>'IDLE')
$$;

create function app_private.socialing_safe_pair(a uuid,b uuid) returns boolean
language sql stable set search_path='' as $$
  select a<>b and not app_private.discovery_blocked(a,b)
    and not exists(select 1 from public.reports r where (r.reporter,r.target_user) in ((a,b),(b,a))
      and r.status<>'DISMISSED')
$$;
revoke all on function app_private.socialing_safe_pair(uuid,uuid) from public,anon,authenticated;

create function app_private.socialing_view(who uuid,u app_private.socialing_units) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('id',u.id,'paired',u.paired,'linkInvite',u.token_hash is not null,'owner',u.owner=who,'version',u.version,
    'activity',u.activity,'district',u.district,'purpose',u.purpose,'expiresAt',u.expires_at,
    'state',case when u.expires_at<=app_private.clock() and u.state in ('PENDING','ACCEPTED','WAITING') then 'EXPIRED'
      when u.partner is not null and (not app_private.active(u.partner) or not app_private.active(u.owner)
        or not app_private.socialing_safe_pair(u.owner,u.partner)) and u.state in ('PENDING','ACCEPTED','WAITING') then 'CANCELLED'
      else u.state end,
    'confirmed',exists(select 1 from app_private.socialing_preferences p where (p.unit,p.uid,p.version)=(u.id,who,u.version)),
    'peerConfirmed',exists(select 1 from app_private.socialing_preferences p where p.unit=u.id and p.uid<>who and p.version=u.version))
  where who in (u.owner,u.partner)
$$;

create function app_private.socialing_windows(raw jsonb) returns tstzmultirange
language plpgsql stable set search_path='' as $$
declare item jsonb; starts timestamptz; ends timestamptz; result tstzmultirange:='{}'; t timestamptz:=app_private.clock();
begin
  if jsonb_typeof(raw) is distinct from 'array' or jsonb_array_length(raw) not between 1 and 8 then
    raise exception '가능한 일정을 한 개 이상 골라 주세요.';
  end if;
  for item in select value from jsonb_array_elements(raw) loop
    if coalesce(item->>'start','') !~ '^20[0-9]{2}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(:[0-9]{2}(\.[0-9]{1,3})?)?(Z|\+09:00)$'
      or coalesce(item->>'end','') !~ '^20[0-9]{2}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(:[0-9]{2}(\.[0-9]{1,3})?)?(Z|\+09:00)$' then
      raise exception '일정은 날짜와 시각을 함께 확인해 주세요.';
    end if;
    starts:=(item->>'start')::timestamptz;
    ends:=(item->>'end')::timestamptz;
    if starts<t+interval '12 hours' or starts>t+interval '30 days'
      or ends-starts not between interval '1 hour' and interval '8 hours' then
      raise exception '12시간 뒤부터 30일 안의 일정을 골라 주세요.';
    end if;
    result:=result+tstzmultirange(tstzrange(starts,ends,'[)'));
  end loop;
  return result;
end $$;

create function app_private.socialing_common(windows tstzmultirange,minutes int,after_at timestamptz) returns tstzmultirange
language sql immutable set search_path='' as $$
  select coalesce(range_agg(tstzrange(greatest(lower(w),after_at),upper(w),'[)')),'{}')
    from unnest(windows) w where upper(w)-greatest(lower(w),after_at)>=make_interval(mins=>minutes)
$$;

create function app_private.socialing_record(who uuid,u app_private.socialing_units,body jsonb) returns void
language plpgsql set search_path='' as $$
declare slots tstzmultirange; formats text[]; genders text[]; ceiling int;
begin
  if (body->>'version')::int is distinct from u.version or body->'consent' is distinct from 'true'::jsonb then
    raise exception '최신 활동 조건과 소개 공개에 동의해 주세요.';
  end if;
  slots:=app_private.socialing_windows(body->'windows');
  if jsonb_typeof(body->'formats') is distinct from 'array' or jsonb_typeof(body->'genders') is distinct from 'array' then
    raise exception '허용할 그룹 구성을 확인해 주세요.';
  end if;
  formats:=array(select distinct jsonb_array_elements_text(body->'formats') order by 1);
  genders:=array(select distinct jsonb_array_elements_text(body->'genders') order by 1);
  ceiling:=(body->>'budget')::int;
  if cardinality(formats)=0 or not (formats <@ (case when u.paired then array['2+2','2+1+1'] else array['2+1+1','1+1+1+1'] end))
    or cardinality(genders)=0 or not genders <@ array['여성','남성','기타'] or ceiling is null or ceiling not between 0 and 200000
    or app_private.socialing_common(slots,(select minutes from app_private.socialing_catalog() where id=u.activity),'-infinity')='{}' then
    raise exception '활동에 필요한 시간, 예산과 그룹 구성을 확인해 주세요.';
  end if;
  insert into app_private.socialing_preferences values(u.id,who,u.version,slots,formats,genders,ceiling)
    on conflict(unit,uid) do update set version=excluded.version,windows=excluded.windows,formats=excluded.formats,
      genders=excluded.genders,budget=excluded.budget;
  perform app_private.event(who,'socialing_consent',u.id);
end $$;

create function app_private.socialing_peer_allowed(who uuid,peer uuid) returns boolean
language sql stable set search_path='' as $$
  select who<>peer and app_private.active(who) and app_private.active(peer)
    and app_private.socialing_safe_pair(who,peer) and (
      app_private.v7_met(who,peer) or app_private.recall_relation(who,peer)
      or exists(select 1 from app_private.experience_attendance a join app_private.recall_consent b on b.session=a.session
        where a.uid=who and b.uid=peer and app_private.finished_attendance(a.session,who)
          and app_private.recall_allowed(a.session,who,peer))
      or exists(select 1 from app_private.activity_introductions i
        where ((i.sender,i.recipient)=(who,peer) or (i.sender,i.recipient)=(peer,who)) and i.state='ACCEPTED'
          and app_private.activity_introduction_readable(i,who))
    )
$$;

create function app_private.socialing_pair_ok(a app_private.socialing_preferences,b app_private.socialing_preferences) returns boolean
language sql stable set search_path='' as $$
  select app_private.socialing_safe_pair(a.uid,b.uid)
    and exists(select 1 from public.profiles p where p.user_id=a.uid and p.gender=any(b.genders))
    and exists(select 1 from public.profiles p where p.user_id=b.uid and p.gender=any(a.genders))
$$;

create function public.socialing_invite_preview(invite text) returns jsonb
language sql stable security definer set search_path='' as $$
  select (select jsonb_build_object('activity',c.label,'minutes',c.minutes,'expiresAt',u.expires_at)
    from app_private.socialing_units u join app_private.socialing_catalog() c on c.id=u.activity
    where invite ~ '^[a-f0-9]{64}$' and u.token_hash=extensions.digest(invite,'sha256') and u.state='PENDING'
      and u.expires_at>app_private.clock() and app_private.active(u.owner))
$$;

create function public.socialing(action text,body jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare who uuid:=auth.uid(); peer uuid; u app_private.socialing_units; token text; activity_key text; district_name text;
  purpose_key text; t timestamptz:=app_private.clock(); desired_windows tstzmultirange;
begin
  if not app_private.active(who) then raise exception '가입 및 인증을 완료해 주세요.'; end if;
  if jsonb_typeof(body) is distinct from 'object' or length(body::text)>4000 then raise exception '소셜링 조건을 확인해 주세요.'; end if;
  if action='status' then
    select * into u from app_private.socialing_units where who in (owner,partner)
      order by (state in ('PENDING','ACCEPTED','WAITING') and expires_at>t) desc,created_at desc,id desc limit 1;
    return app_private.socialing_view(who,u);
  end if;
  if action='peers' then
    return coalesce((select jsonb_agg(to_jsonb(v) order by v.name,v.id) from (
      select p.user_id id,p.nickname name from public.profiles p where app_private.socialing_peer_allowed(who,p.user_id)
      order by p.nickname,p.user_id limit 30) v),'[]');
  end if;
  if action='districts' then
    return (select coalesce(jsonb_agg(d.area order by d.area),'[]') from
      (select distinct area from app_private.v7_venues where enabled and area=any(array[
        '종로구','중구','용산구','성동구','광진구','동대문구','중랑구','성북구','강북구','도봉구',
        '노원구','은평구','서대문구','마포구','양천구','강서구','구로구','금천구','영등포구','동작구',
        '관악구','서초구','강남구','송파구','강동구'])) d);
  end if;
  perform app_private.lock_state();
  perform app_private.limit_action(who,'socialing_write',36);
  if action in ('solo','invite','invite_peer') then
    if not app_private.socialing_available(who) or app_private.socialing_open(who) then
      raise exception '현재 그룹이나 진행 중인 소셜링을 먼저 확인해 주세요.';
    end if;
    activity_key:=body->>'activity';
    district_name:=body->>'district';
    purpose_key:=body->>'purpose';
    if not exists(select 1 from app_private.socialing_catalog() c where c.id=activity_key)
      or purpose_key is null then raise exception '활동과 장소, 목적을 골라 주세요.'; end if;
    if not exists(select 1 from app_private.v7_venues where enabled and area=district_name) then
      raise exception '현재 약속을 진행할 수 있는 지역을 골라 주세요.';
    end if;
    if action='invite' then token:=encode(extensions.gen_random_bytes(32),'hex'); end if;
    if action='invite_peer' then
      peer:=(body->>'peer')::uuid;
      if not app_private.socialing_peer_allowed(who,peer) or not app_private.socialing_available(peer)
        or app_private.socialing_open(peer) or exists(select 1 from app_private.socialing_units recent
          where recent.owner=who and recent.partner=peer and recent.token_hash is null
            and recent.created_at>t-interval '1 day') then raise exception '지금 이 친구에게 요청할 수 없어요.'; end if;
    end if;
    insert into app_private.socialing_units(owner,partner,paired,activity,district,purpose,state,token_hash,expires_at,joined_at)
      values(who,peer,action<>'solo',activity_key,district_name,purpose_key,
        case when action='solo' then 'WAITING' else 'PENDING' end,extensions.digest(token,'sha256'),
        t+interval '7 days',case when action='solo' then t end) returning * into u;
    if action='solo' then perform app_private.socialing_record(who,u,body); end if;
    if peer is not null then perform app_private.notice(peer,'친구와 함께하는 소셜링','활동 초대장을 확인해 주세요.','/socialing'); end if;
    perform app_private.event(who,case when action='solo' then 'socialing_queued' else 'socialing_invite_created' end,u.id);
    return app_private.socialing_view(who,u)||jsonb_build_object('token',token);
  end if;

  if action='accept_link' then
    if coalesce(body->>'token','') !~ '^[a-f0-9]{64}$' then raise exception '이 초대장을 사용할 수 없어요.'; end if;
    select * into u from app_private.socialing_units where token_hash=extensions.digest(body->>'token','sha256');
  else
    select * into u from app_private.socialing_units where id=(body->>'id')::uuid and who in (owner,partner);
  end if;
  if u.id is null or u.expires_at<=t then raise exception '초대 또는 대기 기간이 종료됐어요.'; end if;

  case action
    when 'accept_link','accept_peer' then
      if who=u.partner and u.state in ('ACCEPTED','WAITING','MATCHED') then return app_private.socialing_view(who,u); end if;
      if who=u.owner or u.state<>'PENDING' or (action='accept_peer' and u.partner is distinct from who)
        or not app_private.socialing_available(who) or not app_private.socialing_available(u.owner)
        or app_private.socialing_open(who,u.id) or not app_private.socialing_safe_pair(who,u.owner)
        or (action='accept_peer' and not app_private.socialing_peer_allowed(u.owner,who)) then
        raise exception '이 초대장을 사용할 수 없어요.';
      end if;
      update app_private.socialing_units set partner=who,state='ACCEPTED' where id=u.id returning * into u;
      perform app_private.notice(u.owner,'파트너가 초대에 응답했어요','각자 가능한 일정과 그룹 조건을 정해 주세요.','/socialing');
      perform app_private.event(who,'socialing_invite_accepted',u.id);
    when 'rotate_link' then
      if who<>u.owner or u.state<>'PENDING' or u.token_hash is null then raise exception '이 초대장을 다시 공유할 수 없어요.'; end if;
      token:=encode(extensions.gen_random_bytes(32),'hex');
      update app_private.socialing_units set token_hash=extensions.digest(token,'sha256') where id=u.id returning * into u;
      return app_private.socialing_view(who,u)||jsonb_build_object('token',token);
    when 'confirm' then
      if u.state='WAITING' and exists(select 1 from app_private.socialing_preferences
        where (unit,uid,version)=(u.id,who,u.version)) and (body->>'version')::int=u.version then
        return app_private.socialing_view(who,u);
      end if;
      if u.state<>'ACCEPTED' or not app_private.socialing_available(who)
        or not app_private.socialing_available(case when who=u.owner then u.partner else u.owner end)
        or not app_private.socialing_safe_pair(u.owner,u.partner) then raise exception '파트너 상태를 다시 확인해 주세요.'; end if;
      perform app_private.socialing_record(who,u,body);
      select a.windows*b.windows into desired_windows from app_private.socialing_preferences a
        join app_private.socialing_preferences b on (b.unit,b.version)=(a.unit,a.version)
        where (a.unit,a.uid,a.version,b.uid)=(u.id,u.owner,u.version,u.partner) and a.formats && b.formats;
      if desired_windows is not null and app_private.socialing_common(desired_windows,
        (select minutes from app_private.socialing_catalog() where id=u.activity),t+interval '12 hours')<>'{}' then
        update app_private.socialing_units set state='WAITING',joined_at=t where id=u.id returning * into u;
        perform app_private.event(who,'socialing_queued',u.id);
      end if;
    when 'revise' then
      if not u.paired or u.state not in ('ACCEPTED','WAITING') or (body->>'version')::int is distinct from u.version
        or not app_private.socialing_safe_pair(u.owner,u.partner) then raise exception '최신 파트너 조건을 확인해 주세요.'; end if;
      if not exists(select 1 from app_private.socialing_catalog() c where c.id=body->>'activity') then raise exception '활동을 골라 주세요.'; end if;
      if not exists(select 1 from app_private.v7_venues where enabled and area=body->>'district') then
        raise exception '현재 약속을 진행할 수 있는 지역을 골라 주세요.';
      end if;
      update app_private.socialing_units set activity=body->>'activity',district=body->>'district',purpose=body->>'purpose',
        state='ACCEPTED',version=version+1,joined_at=null where id=u.id returning * into u;
      delete from app_private.socialing_preferences where unit=u.id;
      perform app_private.notice(case when who=u.owner then u.partner else u.owner end,
        '파트너가 활동 조건을 바꿨어요','최신 조건과 일정을 확인해 주세요.','/socialing');
    when 'decline','cancel' then
      if u.state in ('CANCELLED','DECLINED') then return app_private.socialing_view(who,u); end if;
      if u.state not in ('PENDING','ACCEPTED','WAITING') or (action='decline' and (who=u.owner or u.state<>'PENDING')) then
        raise exception '소셜링 상태를 다시 확인해 주세요.';
      end if;
      update app_private.socialing_units set state=case when action='decline' then 'DECLINED' else 'CANCELLED' end
        where id=u.id returning * into u;
      delete from app_private.socialing_preferences where unit=u.id;
      perform app_private.event(who,'socialing_'||action,u.id);
    else raise exception '소셜링 요청을 확인해 주세요.';
  end case;
  return app_private.socialing_view(who,u);
end $$;

revoke all on function public.socialing_invite_preview(text),public.socialing(text,jsonb) from public,anon,authenticated;
grant execute on function public.socialing_invite_preview(text) to anon,authenticated;
grant execute on function public.socialing(text,jsonb) to authenticated;
revoke all on function app_private.socialing_catalog(),app_private.socialing_open(uuid,uuid),
  app_private.socialing_available(uuid),app_private.socialing_view(uuid,app_private.socialing_units),
  app_private.socialing_windows(jsonb),app_private.socialing_common(tstzmultirange,int,timestamptz),
  app_private.socialing_record(uuid,app_private.socialing_units,jsonb),app_private.socialing_peer_allowed(uuid,uuid),
  app_private.socialing_pair_ok(app_private.socialing_preferences,app_private.socialing_preferences)
  from public,anon,authenticated;
