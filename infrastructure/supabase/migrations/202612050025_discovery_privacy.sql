create extension if not exists pgcrypto with schema extensions;

create table app_private.contact_secret (
  singleton boolean primary key default true check(singleton),
  secret bytea not null check(octet_length(secret)=32)
);
insert into app_private.contact_secret(secret) values(extensions.gen_random_bytes(32));

-- A future verified-phone provider writes only a digest derived from its attested E.164 number.
create table app_private.verified_contact_phones (
  user_id uuid primary key references public.private_user_data on delete cascade,
  digest bytea not null unique check(octet_length(digest)=32)
);
create table app_private.contact_blocks (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.private_user_data on delete cascade,
  digest bytea not null check(octet_length(digest)=32),
  suffix text not null check(suffix ~ '^[0-9]{2}$'),
  created_at timestamptz not null default now(),
  unique(owner_id,digest)
);
alter table app_private.contact_secret enable row level security;
alter table app_private.verified_contact_phones enable row level security;
alter table app_private.contact_blocks enable row level security;
revoke all on app_private.contact_secret,app_private.verified_contact_phones,app_private.contact_blocks
  from public,anon,authenticated,service_role;

create function app_private.normalize_contact_phone(input text) returns text
language plpgsql immutable strict set search_path='' as $$
declare number text;
begin
  if length(input)>48 or input !~ '^[0-9+ ().-]+$' then return null; end if;
  number:=regexp_replace(input,'[ ().-]','','g');
  if number ~ '^010[0-9]{8}$' then number:='+82'||substr(number,2); end if;
  if number ~ '^[+]82010[0-9]{8}$' then number:='+82'||substr(number,5); end if;
  if number ~ '^[+][1-9][0-9]{7,14}$' then return number; end if;
  return null;
end $$;

create function app_private.contact_digest(number text) returns bytea
language sql stable strict set search_path='' as $$
  select extensions.hmac(convert_to(number,'UTF8'),secret,'sha256') from app_private.contact_secret
$$;

create function app_private.verified_contact_digest(uid uuid) returns bytea
language sql stable set search_path='' as $$
  select coalesce(
    (select digest from app_private.verified_contact_phones where user_id=uid),
    (select app_private.contact_digest('+1202555010'||slot)
      from generate_series(1,4) slot join auth.users u
        on u.id=('10000000-0000-4000-8000-'||lpad(slot::text,12,'0'))::uuid
        and u.email='neighbor0'||slot||'@example.invalid'
      where app_private.mock() and u.id=uid))
$$;

create function app_private.discovery_blocked(a uuid,b uuid) returns boolean
language sql stable set search_path='' as $$
  select app_private.pair_blocked(a,b)
    or exists(select 1 from app_private.contact_blocks
      where owner_id=a and digest=app_private.verified_contact_digest(b))
    or exists(select 1 from app_private.contact_blocks
      where owner_id=b and digest=app_private.verified_contact_digest(a))
$$;

create function public.contact_privacy(action text,body jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); number text; own_digest bytea; changed bytea;
begin
  if uid is null or not app_private.active(uid) then raise exception '가입 및 인증을 완료해 주세요.'; end if;
  if length(body::text)>256 or action is null or action not in ('get','add','remove') then
    raise exception '입력 항목을 확인해 주세요.';
  end if;
  if action<>'get' then perform app_private.lock_state(); end if;
  perform app_private.limit_action(uid,'contact_privacy_'||action,case when action='get' then 45 else 12 end);
  own_digest:=app_private.verified_contact_digest(uid);
  if action='add' then
    if own_digest is null then raise exception '인증된 전화번호를 연결한 뒤 이용할 수 있어요.'; end if;
    number:=app_private.normalize_contact_phone(body->>'phone');
    if number is null then raise exception '휴대폰 번호 또는 국가번호가 포함된 전화번호를 입력해 주세요.'; end if;
    if (select count(*) from app_private.contact_blocks where owner_id=uid)>=200 then
      raise exception '차단한 번호는 최대 200개까지 관리할 수 있어요.';
    end if;
    insert into app_private.contact_blocks(owner_id,digest,suffix)
      values(uid,app_private.contact_digest(number),right(number,2))
      on conflict(owner_id,digest) do nothing returning digest into changed;
  elsif action='remove' then
    delete from app_private.contact_blocks where owner_id=uid and id=(body->>'id')::uuid returning digest into changed;
  end if;
  -- Invalidate previously exposed results without notifying either person or returning account matches.
  if changed is not null then
    insert into public.discovery_revisions as r(viewer)
    select uid
    union
    select e.viewer from app_private.discovery_exposure e
    where e.candidate=uid and e.viewer<>uid and app_private.verified_contact_digest(e.viewer)=changed
    on conflict(viewer) do update set revision=r.revision+1;
  end if;
  return jsonb_build_object('available',own_digest is not null,'entries',coalesce(
    (select jsonb_agg(jsonb_build_object('id',id,'suffix',suffix) order by created_at desc,id)
      from app_private.contact_blocks where owner_id=uid),'[]'));
end $$;

alter table public.private_user_data
  add column age_tolerance smallint not null default 3 check(age_tolerance between 0 and 10),
  add column max_travel_minutes smallint not null default 90 check(max_travel_minutes between 1 and 180);

create function app_private.ages_compatible(a uuid,b uuid) returns boolean
language sql stable set search_path='' as $$
  select coalesce((select abs(app_private.age(a)-app_private.age(b))<=least(x.age_tolerance,y.age_tolerance)
    from public.private_user_data x join public.private_user_data y on y.user_id=b where x.user_id=a),false)
$$;

create function app_private.travel_limit(a uuid,b uuid) returns integer
language sql stable set search_path='' as $$
  select least(x.max_travel_minutes,y.max_travel_minutes)
  from public.private_user_data x join public.private_user_data y on y.user_id=b where x.user_id=a
$$;

create function public.discovery_preferences(action text,body jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid();
begin
  if uid is null or not app_private.active(uid) then raise exception '가입 및 인증을 완료해 주세요.'; end if;
  if action='set' then
    if coalesce(jsonb_typeof(body->'ageTolerance')='number' and body->>'ageTolerance' ~ '^([0-9]|10)$'
      and jsonb_typeof(body->'maxTravelMinutes')='number' and body->>'maxTravelMinutes' ~ '^[1-9][0-9]{0,2}$',false) is false
      or (body->>'maxTravelMinutes')::integer>180 then
      raise exception '나이 차이는 0~10세, 이동 시간은 1~180분으로 설정해 주세요.';
    end if;
    perform app_private.lock_state();
    perform app_private.limit_action(uid,'discovery_preferences',12);
    update public.private_user_data set age_tolerance=(body->>'ageTolerance')::smallint,
      max_travel_minutes=(body->>'maxTravelMinutes')::smallint where user_id=uid;
  elsif action is distinct from 'get' then raise exception '지원하지 않는 요청이에요.';
  end if;
  return (select jsonb_build_object('ageTolerance',age_tolerance,'maxTravelMinutes',max_travel_minutes)
    from public.private_user_data where user_id=uid);
end $$;

create or replace function app_private.eligible(a uuid,b uuid) returns boolean language sql stable set search_path='' as $$
  select coalesce(a<>b and app_private.active(a) and app_private.active(b)
    and not app_private.discovery_blocked(a,b) and app_private.ages_compatible(a,b)
    and app_private.minutes(a,b)<=app_private.travel_limit(a,b),false)
$$;

create or replace function app_private.invitation_open(gid uuid,sender_id uuid,target_id uuid) returns boolean
language sql stable set search_path='' as $$
  select app_private.member(sender_id,gid) and app_private.eligible(sender_id,target_id)
    and app_private.group_all_eligible(gid,target_id)
    and exists(select 1 from public.groups g where g.id=gid and g.status not in ('EXPIRED','DISBANDED')
      and (g.deadline is null or g.deadline>app_private.clock() or g.first_verified_at is not null))
    and app_private.member_count(gid)<(select group_max from public.app_config)
$$;

create or replace function app_private.visible_person(viewer uuid,target uuid) returns boolean
language sql stable set search_path='' as $$
  select app_private.active(viewer) and app_private.active(target) and not app_private.discovery_blocked(viewer,target)
    and ((app_private.can_discover(viewer) and app_private.receptive(target) and app_private.eligible(viewer,target))
      or exists(select 1 from public.group_members a join public.group_members b using(group_id)
        where a.user_id=viewer and b.user_id=target and a.left_at is null and b.left_at is null)
      or exists(select 1 from public.group_invitations i
        where i.invitee=viewer and i.status='PENDING' and app_private.invitation_open(i.group_id,i.sender,viewer)
          and app_private.member(target,i.group_id)))
$$;

create or replace function public.can_read_profile(uid uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select auth.uid() is not null and (auth.uid()=uid or (
    not app_private.discovery_blocked(auth.uid(),uid)
    and (app_private.visible_person(auth.uid(),uid)
      or app_private.met(auth.uid(),uid) or app_private.lightning_photo_visible(auth.uid(),uid))))
$$;

revoke execute on function app_private.normalize_contact_phone(text),app_private.contact_digest(text),
  app_private.verified_contact_digest(uuid),app_private.discovery_blocked(uuid,uuid),
  app_private.ages_compatible(uuid,uuid),app_private.travel_limit(uuid,uuid) from public,anon,authenticated,service_role;
revoke execute on function public.contact_privacy(text,jsonb),public.discovery_preferences(text,jsonb) from public,anon;
grant execute on function public.contact_privacy(text,jsonb),public.discovery_preferences(text,jsonb) to authenticated;

create or replace function app_private.transit_pairs(uid uuid)
returns table(a_id uuid,b_id uuid,a_rev uuid,b_rev uuid,a_pt extensions.geography,b_pt extensions.geography)
language sql stable set search_path='' as $$
  select a.user_id,b.user_id,a.revision,b.revision,a.point,b.point
  from public.user_locations a join public.user_locations b on a.user_id<>b.user_id
  cross join public.app_config c
  where a.user_id=uid and extensions.st_dwithin(a.point,b.point,c.prefilter_m)
    and app_private.receptive(b.user_id) and app_private.active(b.user_id)
    and app_private.ages_compatible(uid,b.user_id)
    and not app_private.discovery_blocked(uid,b.user_id)
    and (app_private.mock() or (app_private.transit_consented(uid) and app_private.transit_consented(b.user_id)))
$$;

create or replace function app_private.route_pair_state(a uuid,b uuid) returns text
language sql stable set search_path='' as $$
  select case
    when not (app_private.active(a) and app_private.active(b)) or app_private.discovery_blocked(a,b) then 'unavailable'
    when not app_private.ages_compatible(a,b) then 'unavailable'
    when not extensions.st_dwithin(al.point,bl.point,c.prefilter_m) then 'too_far'
    when not (app_private.mock() or (app_private.transit_consented(a) and app_private.transit_consented(b))) then 'unavailable'
    when ab.route_status='NO_ROUTE' or ba.route_status='NO_ROUTE' then 'unavailable'
    when greatest(ab.minutes,ba.minutes)>app_private.travel_limit(a,b) then 'too_far'
    when ab.minutes is null or ba.minutes is null then case when app_private.mock() then 'unavailable' else 'checking' end
    else 'ready'
  end
  from public.user_locations al join public.user_locations bl on bl.user_id=b
  cross join public.app_config c
  cross join lateral (select case when app_private.mock() then 'mock' else 'kakao' end as provider) p
  left join public.transit_time_cache ab on (ab.from_id,ab.to_id,ab.from_revision,ab.to_revision)=(a,b,al.revision,bl.revision)
    and ab.expires_at>app_private.clock() and ab.provider=p.provider
  left join public.transit_time_cache ba on (ba.from_id,ba.to_id,ba.from_revision,ba.to_revision)=(b,a,bl.revision,al.revision)
    and ba.expires_at>app_private.clock() and ba.provider=p.provider
  where al.user_id=a
$$;

create or replace function app_private.kakao_pair_authorized(a uuid,b uuid) returns boolean
language sql stable set search_path='' as $$
  select exists(select 1 from public.user_locations x join public.user_locations y on y.user_id=b
    cross join public.app_config c
    where x.user_id=a and extensions.st_dwithin(x.point,y.point,c.prefilter_m)
      and app_private.ages_compatible(a,b))
    and not app_private.mock() and app_private.active(a) and app_private.active(b)
    and not app_private.discovery_blocked(a,b) and app_private.transit_consented(a) and app_private.transit_consented(b)
    and ((app_private.can_discover(a) and app_private.receptive(b))
      or (app_private.can_discover(b) and app_private.receptive(a))
      or exists(select 1 from app_private.group_route_requests q where (q.from_id,q.to_id)=(least(a,b),greatest(a,b))
        and app_private.group_route_authorized(q)))
$$;

create or replace function app_private.profile_card(viewer uuid,target uuid) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('id',p.user_id,'nickname',p.nickname,'age',app_private.age(p.user_id),'photo',p.photo_path,
    'bio',p.bio,'region',app_private.public_life_zone(p.region),'verified',true,
    'minutes',case when route.minutes<=180 then ceil(route.minutes::numeric/30)*30 end,
    'interests',coalesce((select jsonb_agg(i.label order by i.label) from public.user_interests u
      join public.interests i on i.id=u.interest_id where u.user_id=target),'[]'::jsonb),
    'commonInterests',coalesce((select jsonb_agg(i.label order by i.label) from public.user_interests u
      join public.user_interests v on v.interest_id=u.interest_id and v.user_id=viewer
      join public.interests i on i.id=u.interest_id where u.user_id=target),'[]'::jsonb))
  from public.profiles p cross join lateral (select app_private.minutes(viewer,target) as minutes) route
  where p.user_id=target and viewer=auth.uid() and public.can_read_profile(target)
$$;
