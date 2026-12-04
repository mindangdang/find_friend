set search_path = public, extensions, pg_catalog;

create function app_private.clock() returns timestamptz language sql stable set search_path = '' as $$
  select coalesce((select test_now from app_private.runtime where mock), statement_timestamp())
$$;
create function app_private.mock() returns boolean language sql stable set search_path = '' as $$
  select mock from app_private.runtime
$$;
create function app_private.lock_state() returns void language sql set search_path = '' as $$
  select pg_advisory_xact_lock(21437,1)
$$;
create function app_private.event(actor uuid, event text, entity uuid default null) returns void language sql set search_path = '' as $$
  insert into public.audit_logs(actor,event,entity,created_at) values ($1,$2,$3,app_private.clock())
$$;
create function app_private.active(uid uuid) returns boolean language sql stable set search_path = '' as $$
  select exists (
    select 1 from public.private_user_data u join public.profiles p using(user_id)
    where u.user_id = uid and u.status = 'ACTIVE' and u.terms_at is not null
      and u.identity_at is not null and u.face_at is not null
      and date_part('year',age((app_private.clock() at time zone 'Asia/Seoul')::date,u.birth_date))
        >= (select min_age from public.app_config)
      and exists(select 1 from public.identity_verifications i where i.user_id=uid and i.verified_at=u.identity_at
        and (i.provider<>'mock' or app_private.mock()))
      and exists(select 1 from public.face_verifications f where f.user_id=uid and f.photo_path=p.photo_path and f.verified_at=u.face_at
        and (f.provider<>'mock' or app_private.mock()))
  )
$$;
create function app_private.age(uid uuid) returns int language sql stable set search_path = '' as $$
  select date_part('year',age((app_private.clock() at time zone 'Asia/Seoul')::date,birth_date))::int
  from public.private_user_data where user_id = uid
$$;
create function app_private.minutes(a uuid,b uuid) returns integer language sql stable set search_path = '' as $$
  select greatest(ab.minutes,ba.minutes)
  from public.user_locations al
  join public.user_locations bl on bl.user_id = b
  join public.transit_time_cache ab on ab.from_id = a and ab.to_id = b
    and ab.from_revision = al.revision and ab.to_revision = bl.revision and ab.expires_at > app_private.clock()
  join public.transit_time_cache ba on ba.from_id = b and ba.to_id = a
    and ba.from_revision = bl.revision and ba.to_revision = al.revision and ba.expires_at > app_private.clock()
  where al.user_id = a and extensions.st_dwithin(al.point,bl.point,(select prefilter_m from public.app_config))
$$;
create function app_private.eligible(a uuid,b uuid) returns boolean language sql stable set search_path = '' as $$
  select coalesce(a <> b and app_private.active(a) and app_private.active(b)
    and abs(app_private.age(a)-app_private.age(b)) <= c.age_gap
    and app_private.minutes(a,b) <= c.transit_max
    and not exists(select 1 from public.user_blocks where (blocker,blocked) in ((a,b),(b,a))),false)
  from public.app_config c
$$;
create function public.can_read_profile(uid uuid) returns boolean security definer language sql stable set search_path = '' as $$
  select auth.uid() is not null and (auth.uid() = uid or app_private.eligible(auth.uid(),uid))
$$;
grant select on public.profiles to authenticated;
create policy profile_read on public.profiles for select to authenticated using(public.can_read_profile(user_id));
create policy verified_photo_read on storage.objects for select to authenticated using (
  bucket_id = 'profile-photos' and exists(select 1 from public.profiles p where p.photo_path = name and public.can_read_profile(p.user_id))
);
create policy own_pending_upload on storage.objects for insert to authenticated with check (
  bucket_id = 'profile-photos' and (storage.foldername(name))[1] = auth.uid()::text and array_length(storage.foldername(name),1) = 1
);

create function app_private.limit_action(uid uuid, action_name text, maximum int) returns void language plpgsql set search_path = '' as $$
declare used int;
begin
  insert into app_private.rate_limits(user_id,action,bucket,count) values(uid,action_name,date_trunc('minute',clock_timestamp()),1)
  on conflict(user_id,action) do update set count = case when excluded.bucket = app_private.rate_limits.bucket then app_private.rate_limits.count+1 else 1 end,
  bucket = excluded.bucket returning count into used;
  if used > maximum then raise exception '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.'; end if;
end $$;
create function app_private.points(lon double precision,lat double precision) returns extensions.geography language plpgsql immutable set search_path = '' as $$
begin
  if lon is null or lat is null or not(lon between -180 and 180 and lat between -90 and 90) then
    raise exception '위치 좌표를 확인해 주세요.';
  end if;
  return extensions.st_setsrid(extensions.st_makepoint(lon,lat),4326)::extensions.geography;
end $$;
create function app_private.mock_transit_routing(uid uuid) returns void language sql set search_path = '' as $$
  insert into public.transit_time_cache(from_id,to_id,from_revision,to_revision,minutes,expires_at)
  select a.user_id,b.user_id,a.revision,b.revision,
    least(135,12 + round(extensions.st_distance(a.point,b.point)/440)::int + mod(get_byte(uuid_send(b.user_id),15)::int,12)),
    app_private.clock()+interval '365 days'
  from public.user_locations a join public.user_locations b on a.user_id <> b.user_id
  where app_private.mock() and (a.user_id = uid or b.user_id = uid)
    and extensions.st_dwithin(a.point,b.point,(select prefilter_m from public.app_config))
  on conflict(from_id,to_id) do update set from_revision=excluded.from_revision,to_revision=excluded.to_revision,
    minutes=excluded.minutes,expires_at=excluded.expires_at
$$;
create function public.dev_seed_email(slot int) returns text security definer language sql stable set search_path = '' as $$
  select email from auth.users where app_private.mock()
    and slot between 1 and 30 and email = 'neighbor'||lpad(slot::text,2,'0')||'@example.invalid'
$$;
create function public.dev_mock_enabled() returns boolean security definer language sql stable set search_path = '' as $$
  select app_private.mock()
$$;
create function public.record_identity(uid uuid, provider text, ref text, birthday date) returns void
language plpgsql security definer set search_path = '' as $$
declare t timestamptz := app_private.clock();
begin
  perform app_private.lock_state();
  if provider='mock' and not app_private.mock() then raise exception '테스트 환경 전용 기능입니다.'; end if;
  if birthday is null or birthday > (t at time zone 'Asia/Seoul')::date or birthday < date '1900-01-01'
    or date_part('year',age((t at time zone 'Asia/Seoul')::date,birthday)) < (select min_age from public.app_config)
    then raise exception '만 19세 이상만 가입할 수 있어요.'; end if;
  if not exists(select 1 from public.private_user_data where user_id = uid and terms_at is not null
    and identity_at is null and status = 'PENDING') then raise exception '본인인증을 시작할 수 없는 상태예요.'; end if;
  insert into public.identity_verifications(user_id,provider,reference,verified_at) values(uid,provider,ref,t);
  update public.private_user_data set birth_date=birthday,identity_at=t where user_id=uid;
  perform app_private.event(uid,'identity_verified');
end $$;
create function public.record_face(uid uuid, source text, ref text, photo text) returns void
language plpgsql security definer set search_path = '' as $$
declare t timestamptz := app_private.clock();
begin
  perform app_private.lock_state();
  if source='mock' and not app_private.mock() then raise exception '테스트 환경 전용 기능입니다.'; end if;
  if not exists(select 1 from public.private_user_data where user_id=uid and identity_at is not null and status in ('PENDING','ACTIVE'))
    then raise exception '본인인증을 먼저 완료해 주세요.'; end if;
  if photo is null or not (case when source='mock' then photo in ('fixture:1','fixture:2','fixture:3')
      else split_part(photo,'/',1)=uid::text and exists(select 1 from storage.objects where bucket_id='profile-photos' and name=photo) end)
    then raise exception '대조할 프로필 사진이 없어요.'; end if;
  insert into public.face_verifications(user_id,provider,reference,verified_at,photo_path) values(uid,source,ref,t,photo);
  update public.private_user_data set face_at=t where user_id=uid;
  update public.profiles set photo_path=photo where user_id=uid;
  perform app_private.event(uid,'face_verified');
end $$;
create function app_private.mock_identity_verification(uid uuid) returns void language sql set search_path = '' as $$
  select public.record_identity(uid,'mock',gen_random_uuid()::text,
    ((app_private.clock() at time zone 'Asia/Seoul')::date-interval '27 years')::date)
$$;
create function app_private.mock_face_verification(uid uuid, photo text) returns void language sql set search_path = '' as $$
  select public.record_face(uid,'mock',gen_random_uuid()::text,photo)
$$;
create function app_private.onboarding(uid uuid, action text, body jsonb) returns jsonb language plpgsql set search_path = '' as $$
declare t timestamptz := app_private.clock(); loc extensions.geography; photo text; region_name text;
begin
  if action='terms' then
    insert into public.private_user_data(user_id,terms_at) values(uid,t) on conflict(user_id) do nothing;
    if found then perform app_private.event(uid,'signup_started'); end if;
  elsif action='mock_identity' then
    perform app_private.mock_identity_verification(uid);
  elsif action='mock_face' then
    perform app_private.mock_face_verification(uid,body->>'photo');
  elsif action in ('save_profile','set_location') then
    if not exists(select 1 from public.private_user_data u where u.user_id=uid and u.identity_at is not null
      and u.face_at is not null and u.status in ('PENDING','ACTIVE')) then raise exception '인증을 먼저 완료해 주세요.'; end if;
    if action='set_location' or not exists(select 1 from public.user_locations where user_id=uid) then
      region_name := trim(body->>'region');
      if region_name is null or region_name !~ '^[가-힣]+( [가-힣]+){0,2}(구|시|군|읍|면|동|도)$' or length(region_name)>30
        then raise exception '주소 대신 행정구역만 입력해 주세요.'; end if;
      loc := app_private.points((body->>'lon')::double precision,(body->>'lat')::double precision);
      insert into public.user_locations(user_id,point,region) values(uid,loc,region_name)
        on conflict(user_id) do update set point=excluded.point,region=excluded.region,revision=gen_random_uuid();
      delete from public.transit_time_cache where from_id=uid or to_id=uid;
      perform app_private.mock_transit_routing(uid);
      update public.profiles set region=region_name where user_id=uid;
    end if;
    if action='save_profile' then
      select f.photo_path into photo from public.face_verifications f join public.private_user_data u
        on f.user_id=u.user_id and f.verified_at=u.face_at where f.user_id=uid order by f.id desc limit 1;
      if photo is null or jsonb_typeof(body->'interests') is distinct from 'array' or jsonb_array_length(body->'interests') not between 1 and 10
        then raise exception '사진 인증과 관심사를 확인해 주세요.'; end if;
      insert into public.profiles(user_id,nickname,gender,photo_path,bio,region,last_active)
      select uid,trim(body->>'nickname'),body->>'gender',photo,trim(body->>'bio'),l.region,t
      from public.user_locations l where l.user_id=uid
      on conflict(user_id) do update set nickname=excluded.nickname,gender=excluded.gender,photo_path=excluded.photo_path,bio=excluded.bio,last_active=t;
      delete from public.user_interests where user_id=uid;
      insert into public.user_interests select uid,i from jsonb_array_elements_text(body->'interests') i group by i;
      update public.private_user_data set status='ACTIVE' where user_id=uid and status='PENDING';
      if found then perform app_private.event(uid,'signup_completed'); end if;
    end if;
  end if;
  return jsonb_build_object('ok',true);
end $$;

create function app_private.profile_card(viewer uuid,target uuid) returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'id',p.user_id,'nickname',p.nickname,'age',app_private.age(p.user_id),'gender',p.gender,'photo',p.photo_path,
    'bio',p.bio,'region',p.region,'verified',true,'minutes',app_private.minutes(viewer,target),
    'interests',coalesce((select jsonb_agg(i.label order by i.label) from public.user_interests ui join public.interests i on i.id=ui.interest_id where ui.user_id=target),'[]'::jsonb),
    'commonInterests',coalesce((select jsonb_agg(i.label order by i.label) from public.user_interests ui
      join public.user_interests vi on vi.interest_id=ui.interest_id and vi.user_id=viewer
      join public.interests i on i.id=ui.interest_id where ui.user_id=target),'[]'::jsonb))
  from public.profiles p where p.user_id=target and app_private.eligible(viewer,target)
$$;
create function app_private.recommendations(uid uuid, page_offset int, tag text) returns jsonb
language sql stable set search_path = '' as $$
  with ranked as (
    select p.user_id,
      c.w_transit * (1 - app_private.minutes(uid,p.user_id)::numeric/c.transit_max)
      + c.w_interest * coalesce(sim.shared::numeric/nullif(sim.total,0),0)
      + c.w_age * (1 - abs(app_private.age(uid)-app_private.age(p.user_id))::numeric/c.age_gap)
      + c.w_activity * greatest(0,1 - greatest(0,extract(epoch from app_private.clock()-p.last_active))/2592000) as score
    from public.user_locations l
    join public.user_locations nearby on nearby.user_id<>uid
    join public.profiles p on p.user_id=nearby.user_id
    cross join public.app_config c
    cross join lateral (
      select count(*) filter(where n=2) shared,count(*) total from (
        select count(*) n from public.user_interests where user_id in (uid,p.user_id) group by interest_id
      ) s
    ) sim
    where l.user_id=uid and extensions.st_dwithin(l.point,nearby.point,c.prefilter_m)
    and app_private.eligible(uid,p.user_id) and (tag is null or exists(
      select 1 from public.user_interests i where i.user_id=p.user_id and i.interest_id=tag))
    order by score desc,p.user_id limit 24 offset greatest(0,least(page_offset,100000))
  )
  select coalesce(jsonb_agg(app_private.profile_card(uid,user_id) order by score desc,user_id),'[]'::jsonb) from ranked
$$;

create table app_private.route_leases (
  from_id uuid references public.user_locations on delete cascade, to_id uuid references public.user_locations on delete cascade,
  expires_at timestamptz not null, primary key(from_id,to_id)
);
create function public.claim_routes(uid uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare response jsonb;
begin
  if not app_private.active(uid) or app_private.mock() then return '[]'::jsonb; end if;
  perform app_private.limit_action(uid,'route_refresh',3);
  with pairs as (
    select a.user_id a_id,b.user_id b_id,a.revision a_rev,b.revision b_rev,a.point a_pt,b.point b_pt
    from public.user_locations a join public.user_locations b on a.user_id<>b.user_id
    cross join public.app_config c
    where a.user_id=uid and extensions.st_dwithin(a.point,b.point,c.prefilter_m)
      and app_private.active(b.user_id) and abs(app_private.age(uid)-app_private.age(b.user_id))<=c.age_gap
      and not exists(select 1 from public.user_blocks where (blocker,blocked) in ((uid,b.user_id),(b.user_id,uid)))
  ), directions as (
    select * from pairs union all select b_id,a_id,b_rev,a_rev,b_pt,a_pt from pairs
  ), missing as (
    select d.* from directions d where not exists(select 1 from public.transit_time_cache x
      where x.from_id=d.a_id and x.to_id=d.b_id and x.from_revision=d.a_rev and x.to_revision=d.b_rev and x.expires_at>now())
      and not exists(select 1 from app_private.route_leases x where x.from_id=d.a_id and x.to_id=d.b_id and x.expires_at>now())
    order by a_id,b_id limit 12
  ), leases as (
    insert into app_private.route_leases select a_id,b_id,now()+interval '3 minutes' from missing
    on conflict(from_id,to_id) do update set expires_at=excluded.expires_at where app_private.route_leases.expires_at<=now()
    returning from_id,to_id
  )
  select coalesce(jsonb_agg(jsonb_build_object('fromId',m.a_id,'toId',m.b_id,'fromRevision',m.a_rev,'toRevision',m.b_rev,
    'from',jsonb_build_object('lat',extensions.st_y(m.a_pt::extensions.geometry),'lon',extensions.st_x(m.a_pt::extensions.geometry)),
    'to',jsonb_build_object('lat',extensions.st_y(m.b_pt::extensions.geometry),'lon',extensions.st_x(m.b_pt::extensions.geometry)))),'[]'::jsonb)
  into response from missing m join leases l on (m.a_id,m.b_id)=(l.from_id,l.to_id);
  return response;
end $$;
create function public.store_route(a uuid,b uuid,ar uuid,br uuid,travel_minutes int) returns void language sql security definer set search_path = '' as $$
  insert into public.transit_time_cache(from_id,to_id,from_revision,to_revision,minutes,expires_at)
  select a,b,ar,br,travel_minutes,now()+interval '7 days' from public.user_locations al,public.user_locations bl
  where al.user_id=a and bl.user_id=b and al.revision=ar and bl.revision=br and not app_private.mock()
  on conflict(from_id,to_id) do update set from_revision=excluded.from_revision,to_revision=excluded.to_revision,
    minutes=excluded.minutes,expires_at=excluded.expires_at
$$;
