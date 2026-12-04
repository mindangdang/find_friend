alter table app_private.route_leases add column token uuid not null default gen_random_uuid(),
  add column from_revision uuid, add column to_revision uuid, add column claimed_until timestamptz not null default now();

create function app_private.group_route_authorized(q app_private.group_route_requests) returns boolean
language sql stable set search_path='' as $$
  select q.expires_at>now() and app_private.active(q.owner_id) and app_private.can_discover(q.owner_id)
    and (q.group_id is null or (app_private.member(q.owner_id,q.group_id) and exists(
      select 1 from public.groups g where g.id=q.group_id and g.status not in ('EXPIRED','DISBANDED')
        and (g.deadline is null or g.deadline>app_private.clock() or g.first_verified_at is not null))))
    and not exists(select 1 from unnest(array[q.from_id,q.to_id]) x where x<>q.owner_id and (
      app_private.pair_blocked(q.owner_id,x)
      or not (
        app_private.member(x,q.group_id)
        or exists(select 1 from public.group_invitations i where i.group_id=q.group_id and i.invitee=x and i.status='PENDING')
        or (app_private.receptive(x) and app_private.eligible(q.owner_id,x))
      )))
$$;

create function app_private.kakao_pair_authorized(a uuid,b uuid) returns boolean
language sql stable set search_path='' as $$
  select exists(select 1 from public.user_locations x join public.user_locations y on y.user_id=b
    cross join public.app_config c
    where x.user_id=a and extensions.st_dwithin(x.point,y.point,c.prefilter_m)
      and abs(app_private.age(a)-app_private.age(b))<=c.age_gap)
    and not app_private.mock() and app_private.active(a) and app_private.active(b)
    and not app_private.pair_blocked(a,b) and app_private.transit_consented(a) and app_private.transit_consented(b)
    and ((app_private.can_discover(a) and app_private.receptive(b))
      or (app_private.can_discover(b) and app_private.receptive(a))
      or exists(select 1 from app_private.group_route_requests q where (q.from_id,q.to_id)=(least(a,b),greatest(a,b))
        and app_private.group_route_authorized(q)))
$$;

create or replace function public.claim_kakao_routes(uid uuid default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare day_seoul date:=(now() at time zone 'Asia/Seoul')::date; capacity int; response jsonb;
begin
  if app_private.mock() then return '[]'; end if;
  perform pg_advisory_xact_lock_shared(21437,1);
  if uid is not null then
    if not app_private.active(uid) or not app_private.can_discover(uid) or not app_private.transit_consented(uid) then return '[]'; end if;
    perform app_private.limit_action(uid,'kakao_route_refresh',3);
  end if;
  perform pg_advisory_xact_lock(21437,5);
  delete from app_private.group_route_requests where expires_at<=now();
  delete from app_private.route_leases where expires_at<now()-interval '1 day';
  insert into app_private.kakao_transit_budget values(day_seoul,0) on conflict do nothing;
  select least(6,300-requests) into capacity from app_private.kakao_transit_budget where day=day_seoul;
  if capacity=0 then return '[]'; end if;
  with group_queue as materialized (
    select q.from_id,q.to_id,min(q.requested_at) requested_at
    from app_private.group_route_requests q
    where (uid is null or q.owner_id=uid) and app_private.group_route_authorized(q)
      and app_private.route_pair_state(q.from_id,q.to_id)='checking'
    group by q.from_id,q.to_id
  ), origins as materialized (
    select c.user_id from app_private.kakao_transit_consent c
    where (uid is null or c.user_id=uid) and app_private.active(c.user_id) and app_private.can_discover(c.user_id)
    order by hashtext(c.user_id::text||date_trunc('hour',now())::text),c.user_id limit 32
  ), unordered as (
    select g.from_id a,g.to_id b,g.requested_at from group_queue g
    union all
    select least(d.a_id,d.b_id),greatest(d.a_id,d.b_id),null::timestamptz
    from origins o cross join lateral app_private.transit_pairs(o.user_id) d
  ), pairs as (
    select a,b,min(requested_at) requested_at from unordered group by a,b
  ), directions as (
    select a,b,requested_at from pairs union all select b,a,requested_at from pairs
  ), missing as materialized (
    select d.*,x.revision ar,y.revision br,x.point origin,y.point destination,
      row_number() over(partition by d.a order by d.requested_at nulls last,d.b) as origin_turn
    from directions d join public.user_locations x on x.user_id=d.a join public.user_locations y on y.user_id=d.b
    where not exists(select 1 from public.transit_time_cache c
      where (c.from_id,c.to_id,c.from_revision,c.to_revision)=(d.a,d.b,x.revision,y.revision)
        and c.provider='kakao' and c.expires_at>app_private.clock()+
          case when d.requested_at is null then interval '15 minutes' else interval '0' end)
      and not exists(select 1 from app_private.route_leases l where (l.from_id,l.to_id)=(d.a,d.b) and l.expires_at>now()
        and (l.from_revision,l.to_revision)=(x.revision,y.revision))
    order by d.requested_at nulls last,origin_turn,hashtext(d.a::text||date_trunc('hour',now())::text),d.a,d.b limit capacity
  ), leases as (
    insert into app_private.route_leases(from_id,to_id,from_revision,to_revision,expires_at,claimed_until)
      select a,b,ar,br,now()+interval '1 minute',now()+interval '20 seconds' from missing
    on conflict(from_id,to_id) do update set
      token=excluded.token,from_revision=excluded.from_revision,to_revision=excluded.to_revision,claimed_until=excluded.claimed_until,
      attempts=case when (app_private.route_leases.from_revision,app_private.route_leases.to_revision)
          is distinct from (excluded.from_revision,excluded.to_revision) then 1 else least(app_private.route_leases.attempts+1,8) end,
      expires_at=case when (app_private.route_leases.from_revision,app_private.route_leases.to_revision)
          is distinct from (excluded.from_revision,excluded.to_revision) then excluded.expires_at
        else now()+make_interval(mins=>least(60,(2^app_private.route_leases.attempts)::int)) end
    returning from_id,to_id,token
  )
  select coalesce(jsonb_agg(jsonb_build_object('fromId',m.a,'toId',m.b,'fromRevision',m.ar,'toRevision',m.br,'leaseId',l.token,
    'from',jsonb_build_object('lat',extensions.st_y(m.origin::extensions.geometry),'lon',extensions.st_x(m.origin::extensions.geometry)),
    'to',jsonb_build_object('lat',extensions.st_y(m.destination::extensions.geometry),'lon',extensions.st_x(m.destination::extensions.geometry))
  ) order by m.requested_at nulls last,m.origin_turn,m.a,m.b),'[]')
  into response from missing m join leases l on (m.a,m.b)=(l.from_id,l.to_id);
  update app_private.kakao_transit_budget set requests=requests+jsonb_array_length(response) where day=day_seoul;
  return response;
end $$;

create function public.kakao_route_current(a uuid,b uuid,ar uuid,br uuid,lease_id uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select app_private.kakao_pair_authorized(a,b)
    and exists(select 1 from public.user_locations x where (x.user_id,x.revision)=(a,ar))
    and exists(select 1 from public.user_locations y where (y.user_id,y.revision)=(b,br))
    and exists(select 1 from app_private.route_leases l where (l.from_id,l.to_id,l.from_revision,l.to_revision,l.token)=(a,b,ar,br,lease_id)
      and l.claimed_until>now())
$$;

create function public.store_kakao_route(a uuid,b uuid,ar uuid,br uuid,travel_minutes int,outcome text,lease_id uuid) returns boolean
language plpgsql security definer set search_path='' as $$
begin
  perform pg_advisory_xact_lock_shared(21437,1);
  perform pg_advisory_xact_lock(21437,5);
  if not public.kakao_route_current(a,b,ar,br,lease_id)
    or not coalesce((outcome='OK' and travel_minutes between 1 and 1440) or (outcome='NO_ROUTE' and travel_minutes is null),false)
    then return false; end if;
  insert into public.transit_time_cache(from_id,to_id,from_revision,to_revision,minutes,expires_at,provider,route_status,checked_at)
    values(a,b,ar,br,travel_minutes,now()+case when outcome='OK' then interval '24 hours' else interval '2 hours' end,'kakao',outcome,now())
    on conflict(from_id,to_id) do update set from_revision=excluded.from_revision,to_revision=excluded.to_revision,
      minutes=excluded.minutes,expires_at=excluded.expires_at,provider='kakao',route_status=excluded.route_status,checked_at=now();
  delete from app_private.route_leases l where (l.from_id,l.to_id,l.token)=(a,b,lease_id);
  return true;
end $$;

revoke execute on function public.kakao_route_current(uuid,uuid,uuid,uuid),
  public.store_kakao_route(uuid,uuid,uuid,uuid,int,text) from service_role;
revoke execute on function public.kakao_route_current(uuid,uuid,uuid,uuid,uuid),
  public.store_kakao_route(uuid,uuid,uuid,uuid,int,text,uuid),
  app_private.group_route_authorized(app_private.group_route_requests),app_private.kakao_pair_authorized(uuid,uuid) from public,anon,authenticated;
grant execute on function public.kakao_route_current(uuid,uuid,uuid,uuid,uuid),
  public.store_kakao_route(uuid,uuid,uuid,uuid,int,text,uuid) to service_role;
select cron.schedule('dongne-kakao-transit','*/2 * * * *','select app_private.enqueue_kakao_refresh()');
