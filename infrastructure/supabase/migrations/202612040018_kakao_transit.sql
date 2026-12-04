alter table public.transit_time_cache
  alter column minutes drop not null,
  add column provider text not null default 'legacy' check(provider in ('legacy','mock','kakao')),
  add column checked_at timestamptz not null default now(),
  add column route_status text not null default 'OK',
  add constraint transit_route_status check((route_status='OK' and minutes is not null)
    or (route_status='NO_ROUTE' and minutes is null));
update public.transit_time_cache set provider='mock' where app_private.mock();

create table app_private.kakao_transit_consent (
  user_id uuid primary key references public.profiles on delete cascade,
  consented_at timestamptz not null
);
alter table app_private.kakao_transit_consent enable row level security;

create table app_private.kakao_transit_budget (
  day date primary key,
  requests int not null check(requests between 0 and 300)
);
alter table app_private.kakao_transit_budget enable row level security;

create function app_private.transit_consented(uid uuid) returns boolean
language sql stable set search_path='' as $$
  select exists(select 1 from app_private.kakao_transit_consent c where c.user_id=uid)
$$;

create function public.transit_consent(action text, body jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid();
begin
  if uid is null or not app_private.active(uid) then raise exception '가입 및 인증을 완료해 주세요.'; end if;
  if action='allow' then
    perform app_private.limit_action(uid,'transit_consent',6);
    insert into app_private.kakao_transit_consent values(uid,app_private.clock()) on conflict do nothing;
  elsif action='revoke' then
    perform app_private.lock_state();
    delete from app_private.kakao_transit_consent where user_id=uid;
    delete from public.transit_time_cache where provider='kakao' and uid in (from_id,to_id);
    delete from app_private.route_leases where uid in (from_id,to_id);
  elsif action is distinct from 'get' then
    raise exception '지원하지 않는 요청이에요.';
  end if;
  return to_jsonb(app_private.transit_consented(uid));
end $$;

create or replace function app_private.minutes(a uuid,b uuid) returns integer
language sql stable set search_path='' as $$
  select greatest(ab.minutes,ba.minutes)
  from public.user_locations al join public.user_locations bl on bl.user_id=b
  join public.transit_time_cache ab on (ab.from_id,ab.to_id,ab.from_revision,ab.to_revision)=(a,b,al.revision,bl.revision)
  join public.transit_time_cache ba on (ba.from_id,ba.to_id,ba.from_revision,ba.to_revision)=(b,a,bl.revision,al.revision)
  where al.user_id=a and ab.route_status='OK' and ba.route_status='OK'
    and least(ab.expires_at,ba.expires_at)>app_private.clock()
    and ab.provider=case when app_private.mock() then 'mock' else 'kakao' end and ba.provider=ab.provider
    and (app_private.mock() or (app_private.transit_consented(a) and app_private.transit_consented(b)))
$$;

-- Existing pending invitations may use their original route provenance until it expires.
create table app_private.legacy_group_invites (
  group_id uuid not null references public.groups on delete cascade,
  invitee uuid not null references public.profiles on delete cascade,
  issued_at timestamptz not null,
  primary key(group_id,invitee)
);
alter table app_private.legacy_group_invites enable row level security;
insert into app_private.legacy_group_invites
  select group_id,invitee,created_at from public.group_invitations where status='PENDING' and not app_private.mock();

create function app_private.legacy_invite_pair(a uuid,b uuid) returns boolean
language sql stable set search_path='' as $$
  select exists(select 1 from public.user_locations al join public.user_locations bl on bl.user_id=b
    join public.transit_time_cache ab on (ab.from_id,ab.to_id,ab.from_revision,ab.to_revision)=(a,b,al.revision,bl.revision)
    join public.transit_time_cache ba on (ba.from_id,ba.to_id,ba.from_revision,ba.to_revision)=(b,a,bl.revision,al.revision)
    where al.user_id=a and ab.provider='legacy' and ba.provider='legacy'
      and least(ab.expires_at,ba.expires_at)>app_private.clock() and greatest(ab.minutes,ba.minutes)<=90
      and app_private.active(a) and app_private.active(b) and not app_private.pair_blocked(a,b)
      and abs(app_private.age(a)-app_private.age(b))<=(select age_gap from public.app_config))
$$;

create or replace function app_private.invitation_open(gid uuid,sender_id uuid,target_id uuid) returns boolean
language sql stable set search_path='' as $$
  select app_private.member(sender_id,gid)
    and exists(select 1 from public.groups g where g.id=gid and g.status not in ('EXPIRED','DISBANDED')
      and (g.deadline is null or g.deadline>app_private.clock() or g.first_verified_at is not null))
    and app_private.member_count(gid)<(select group_max from public.app_config)
    and (
      (app_private.eligible(sender_id,target_id) and app_private.group_all_eligible(gid,target_id))
      or (exists(select 1 from app_private.legacy_group_invites l join public.group_invitations i
        on (i.group_id,i.invitee,i.created_at)=(l.group_id,l.invitee,l.issued_at)
        where i.group_id=gid and i.invitee=target_id and i.sender=sender_id and i.status='PENDING')
        and not exists(select 1 from public.group_members m where m.group_id=gid and m.left_at is null
          and not (app_private.eligible(m.user_id,target_id) or app_private.legacy_invite_pair(m.user_id,target_id)))
        and not exists(select 1 from public.group_members a join public.group_members b
          on b.group_id=a.group_id and a.user_id<b.user_id where a.group_id=gid and a.left_at is null and b.left_at is null
          and not (app_private.eligible(a.user_id,b.user_id) or app_private.legacy_invite_pair(a.user_id,b.user_id))))
    )
$$;

create or replace function app_private.mock_transit_routing(uid uuid) returns void
language sql set search_path='' as $$
  insert into public.transit_time_cache(from_id,to_id,from_revision,to_revision,minutes,expires_at,provider)
  select a.user_id,b.user_id,a.revision,b.revision,
    least(135,12+round(extensions.st_distance(a.point,b.point)/440)::int+mod(get_byte(uuid_send(b.user_id),15)::int,12)),
    app_private.clock()+interval '365 days','mock'
  from public.user_locations a join public.user_locations b on a.user_id<>b.user_id
  where app_private.mock() and uid in (a.user_id,b.user_id)
    and extensions.st_dwithin(a.point,b.point,(select prefilter_m from public.app_config))
  on conflict(from_id,to_id) do update set from_revision=excluded.from_revision,to_revision=excluded.to_revision,
    minutes=excluded.minutes,expires_at=excluded.expires_at,provider='mock',route_status='OK',checked_at=now()
$$;

create or replace function app_private.transit_pairs(uid uuid)
returns table(a_id uuid,b_id uuid,a_rev uuid,b_rev uuid,a_pt extensions.geography,b_pt extensions.geography)
language sql stable set search_path='' as $$
  select a.user_id,b.user_id,a.revision,b.revision,a.point,b.point
  from public.user_locations a join public.user_locations b on a.user_id<>b.user_id
  cross join public.app_config c
  where a.user_id=uid and extensions.st_dwithin(a.point,b.point,c.prefilter_m)
    and app_private.receptive(b.user_id) and app_private.active(b.user_id)
    and abs(app_private.age(uid)-app_private.age(b.user_id))<=c.age_gap
    and not app_private.pair_blocked(uid,b.user_id)
    and (app_private.mock() or (app_private.transit_consented(uid) and app_private.transit_consented(b.user_id)))
$$;

create function public.claim_kakao_routes(uid uuid default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare day_seoul date:=(now() at time zone 'Asia/Seoul')::date; capacity int; response jsonb;
begin
  if app_private.mock() then return '[]'; end if;
  if uid is not null then
    if not app_private.active(uid) or not app_private.can_discover(uid) or not app_private.transit_consented(uid) then return '[]'; end if;
    perform app_private.limit_action(uid,'kakao_route_refresh',3);
  end if;
  perform pg_advisory_xact_lock(21437,5);
  insert into app_private.kakao_transit_budget values(day_seoul,0) on conflict do nothing;
  select least(12,300-requests) into capacity from app_private.kakao_transit_budget where day=day_seoul;
  with origins as materialized (
    select c.user_id from app_private.kakao_transit_consent c
    where (uid is null or c.user_id=uid) and app_private.active(c.user_id) and app_private.can_discover(c.user_id)
    order by (select p.last_active from public.profiles p where p.user_id=c.user_id)>=now()-interval '7 days' desc,
      hashtext(c.user_id::text||date_trunc('hour',now())::text),c.user_id limit 32
  ), pairs as (select d.* from origins o cross join lateral app_private.transit_pairs(o.user_id) d),
  directions as (
    select * from pairs union select b_id,a_id,b_rev,a_rev,b_pt,a_pt from pairs
  ), missing as materialized (
    select d.* from directions d where not exists(select 1 from public.transit_time_cache x
      where (x.from_id,x.to_id,x.from_revision,x.to_revision)=(d.a_id,d.b_id,d.a_rev,d.b_rev)
        and x.provider='kakao' and x.expires_at>now()+interval '15 minutes')
      and not exists(select 1 from app_private.route_leases x where (x.from_id,x.to_id)=(d.a_id,d.b_id) and x.expires_at>now())
    order by exists(select 1 from public.transit_time_cache x
      where (x.from_id,x.to_id,x.from_revision,x.to_revision)=(d.a_id,d.b_id,d.a_rev,d.b_rev) and x.provider='kakao'),
      exists(select 1 from app_private.meeting_intents i where i.user_id in (d.a_id,d.b_id) and i.ends_at>now()) desc,
      exists(select 1 from app_private.activity_saves a join app_private.activity_saves b using(activity_id)
        where a.user_id=d.a_id and b.user_id=d.b_id and (a.public_interest or b.public_interest)) desc,
      d.a_id,d.b_id limit capacity
  ), leases as (
    insert into app_private.route_leases(from_id,to_id,expires_at) select a_id,b_id,now()+interval '3 minutes' from missing
    on conflict(from_id,to_id) do update set attempts=least(app_private.route_leases.attempts+1,8),
      expires_at=now()+make_interval(mins=>least(180,3*(2^app_private.route_leases.attempts)::int))
    where app_private.route_leases.expires_at<=now()
    returning from_id,to_id
  )
  select coalesce(jsonb_agg(jsonb_build_object('fromId',m.a_id,'toId',m.b_id,'fromRevision',m.a_rev,'toRevision',m.b_rev,
    'from',jsonb_build_object('lat',extensions.st_y(m.a_pt::extensions.geometry),'lon',extensions.st_x(m.a_pt::extensions.geometry)),
    'to',jsonb_build_object('lat',extensions.st_y(m.b_pt::extensions.geometry),'lon',extensions.st_x(m.b_pt::extensions.geometry)))),'[]')
  into response from missing m join leases l on (m.a_id,m.b_id)=(l.from_id,l.to_id);
  update app_private.kakao_transit_budget set requests=requests+jsonb_array_length(response) where day=day_seoul;
  return response;
end $$;

create function public.store_kakao_route(a uuid,b uuid,ar uuid,br uuid,travel_minutes int,outcome text) returns void
language plpgsql security definer set search_path='' as $$
begin
  perform app_private.lock_state();
  with saved as (
    insert into public.transit_time_cache(from_id,to_id,from_revision,to_revision,minutes,expires_at,provider,route_status,checked_at)
    select a,b,ar,br,travel_minutes,now()+case when outcome='OK' then interval '24 hours' else interval '2 hours' end,
      'kakao',outcome,now()
    from public.user_locations al,public.user_locations bl,app_private.route_leases l
    where (al.user_id,bl.user_id,al.revision,bl.revision)=(a,b,ar,br) and (l.from_id,l.to_id)=(a,b) and l.expires_at>now()
      and not app_private.mock() and app_private.transit_consented(a) and app_private.transit_consented(b)
      and app_private.active(a) and app_private.active(b) and not app_private.pair_blocked(a,b)
    on conflict(from_id,to_id) do update set from_revision=excluded.from_revision,to_revision=excluded.to_revision,
      minutes=excluded.minutes,expires_at=excluded.expires_at,provider='kakao',route_status=excluded.route_status,checked_at=now()
    returning from_id,to_id
  )
  delete from app_private.route_leases l using saved s where (l.from_id,l.to_id)=(s.from_id,s.to_id);
end $$;

revoke execute on function public.claim_routes(uuid),public.store_route(uuid,uuid,uuid,uuid,int) from service_role;
revoke execute on function public.transit_consent(text,jsonb) from public,anon;
grant execute on function public.transit_consent(text,jsonb) to authenticated;
revoke execute on function public.claim_kakao_routes(uuid),public.store_kakao_route(uuid,uuid,uuid,uuid,int,text) from public,anon,authenticated;
grant execute on function public.claim_kakao_routes(uuid),public.store_kakao_route(uuid,uuid,uuid,uuid,int,text) to service_role;
revoke execute on function app_private.transit_consented(uuid) from public,anon,authenticated;
revoke execute on function app_private.legacy_invite_pair(uuid,uuid) from public,anon,authenticated;
