-- Run only in the disposable mock stack. The runner rolls back all synthetic data.
create temp table v7_timings(scale text, scenario text, elapsed_ms numeric);

create function pg_temp.v7_read_samples(test_scale text, actor uuid) returns void
language plpgsql as $$
declare example record; repetitions int; started timestamptz;
begin
  perform set_config('request.jwt.claim.sub',actor::text,true);
  delete from app_private.rate_limits where user_id=actor;
  for example in select * from (values
    ('V6 홈 주요 조회',$call$jsonb_build_array(public.app_query('self'),public.situation_home('list','{"timezone":"Asia/Seoul"}'),public.app_query('invites'),public.lightning_read('list'))$call$),
    ('V7 홈 주요 조회',$call$jsonb_build_array(public.app_query('self'),public.v7_market('cohort'),public.intent_catalog('list'),public.v7_discovery('search'),public.v7_proposal('list'),public.social_story('discover_v7'))$call$),
    ('V6 친구 탐색',$call$public.friend_discovery('new')$call$),
    ('V7 사람 탐색',$call$public.v7_discovery('search')$call$),
    ('V6 활동 탐색',$call$public.friend_discovery('new','{"intentActivity":"coffee"}')$call$),
    ('V7 활동 탐색',$call$public.v7_discovery('search','{"activity":"coffee","purpose":"friend"}')$call$),
    ('V7 참가자 상세',$call$public.v7_discovery('profile','{"person":"10000000-0000-4000-8000-000000000002"}')$call$),
    ('V7 만남 기회·자동 조합',$call$public.v7_proposal('search','{"activity":"coffee","purpose":"friend"}')$call$),
    ('V7 재만남 목록',$call$public.v7_relationship('list')$call$)
  ) as cases(name, query) loop
    for repetitions in 1..18 loop
      started:=clock_timestamp();
      execute 'select '||example.query;
      if repetitions>2 then
        insert into v7_timings values(test_scale,example.name,extract(epoch from clock_timestamp()-started)*1000);
      end if;
    end loop;
  end loop;
end $$;

create function pg_temp.v7_write_samples(test_scale text, a uuid, b uuid, c uuid) returns void
language plpgsql as $$
declare terms jsonb; card jsonb; response jsonb; actor uuid; i int; started timestamptz;
  create_ms numeric; response_ms numeric; confirm_ms numeric;
  starts timestamptz:=(date_trunc('day',app_private.clock() at time zone 'Asia/Seoul') at time zone 'Asia/Seoul')
    +interval '1 day 13 hours';
begin
  for i in 1..18 loop
    begin
      terms:=jsonb_build_object('activity','coffee','purpose','friend','venueId','mangwon','startsAt',starts,
        'endsAt',starts+interval '1 hour','budget',0,'open',false,'people',array[b,c],'requestId',gen_random_uuid());
      perform set_config('request.jwt.claim.sub',a::text,true);
      started:=clock_timestamp();
      card:=public.v7_proposal('create',terms);
      create_ms:=extract(epoch from clock_timestamp()-started)*1000;
      foreach actor in array array[b,c] loop
        perform set_config('request.jwt.claim.sub',actor::text,true);
        started:=clock_timestamp();
        response:=public.v7_proposal('accept',jsonb_build_object('id',card->'id','version',card->'version'));
        if actor=b then response_ms:=extract(epoch from clock_timestamp()-started)*1000; end if;
        card:=response;
      end loop;
      perform set_config('request.jwt.claim.sub',a::text,true);
      card:=public.v7_proposal('freeze',jsonb_build_object('id',card->'id','version',card->'version'));
      response:=jsonb_build_object('id',card->'id','version',card->'version','agreed',true);
      foreach actor in array array[a,b,c] loop
        perform set_config('request.jwt.claim.sub',actor::text,true);
        started:=clock_timestamp();
        card:=public.v7_proposal('consent',response);
        if actor=c then confirm_ms:=extract(epoch from clock_timestamp()-started)*1000; end if;
      end loop;
      assert card->>'status'='CONFIRMED', 'Benchmark did not confirm the proposal';
      raise exception using errcode='ZV700',message='rollback benchmark proposal';
    exception when sqlstate 'ZV700' then
      if i>2 then
        insert into v7_timings values(test_scale,'V7 제안 생성',create_ms),
          (test_scale,'V7 초대 응답',response_ms),(test_scale,'V7 마지막 동의·확정',confirm_ms);
      end if;
    end;
  end loop;
end $$;

create temp table v7_benchmark_accounts as
select '10000000-0000-4000-8000-000000000001'::uuid a, '10000000-0000-4000-8000-000000000002'::uuid b,
  '10000000-0000-4000-8000-000000000003'::uuid c;
update app_private.v7_policy set mock_deposit_amount=0;
select count(*) as fixture_profiles from public.profiles;
do $$begin
  perform pg_temp.v7_read_samples('기본',a) from v7_benchmark_accounts;
  perform pg_temp.v7_write_samples('기본',a,b,c) from v7_benchmark_accounts;
end $$;

create temp table v7_benchmark_profiles as
select gen_random_uuid() id, n from generate_series(1,200) n;

insert into auth.users(id,aud,role,email,email_confirmed_at,created_at,updated_at)
select id,'authenticated','authenticated','perf-'||n||'@example.invalid',now(),now(),now() from v7_benchmark_profiles;
insert into public.private_user_data(user_id,birth_date,terms_at,identity_at,face_at,status,social_mode)
select id,u.birth_date,now(),now(),now(),'ACTIVE','I'
from v7_benchmark_profiles cross join v7_benchmark_accounts x join public.private_user_data u on u.user_id=x.b;
insert into public.profiles(user_id,nickname,gender,photo_path,bio,region,last_active)
select id,'성능 가상 '||n,p.gender,'benchmark/'||id,'',p.region,app_private.clock()-interval '3 days'
from v7_benchmark_profiles cross join v7_benchmark_accounts x join public.profiles p on p.user_id=x.b;
insert into public.identity_verifications(user_id,provider,reference,verified_at)
select id,'mock','bench-id-'||id,now() from v7_benchmark_profiles;
insert into public.face_verifications(user_id,provider,reference,verified_at,photo_path)
select id,'mock','bench-face-'||id,now(),'benchmark/'||id from v7_benchmark_profiles;
insert into public.user_locations(user_id,point,region)
select id,l.point,l.region from v7_benchmark_profiles cross join v7_benchmark_accounts x
join public.user_locations l on l.user_id=x.b;
insert into app_private.v7_preferences(user_id,discoverable,other_activities)
select id,true,true from v7_benchmark_profiles;
do $$begin
  perform app_private.mock_transit_routing(a) from v7_benchmark_accounts;
  perform pg_temp.v7_read_samples('합성 +200',a) from v7_benchmark_accounts;
  perform pg_temp.v7_write_samples('합성 +200',a,b,c) from v7_benchmark_accounts;
end $$;

select scale,scenario,count(*) as samples,
  round(percentile_cont(.5) within group(order by elapsed_ms)::numeric,2) as p50_ms,
  round(percentile_cont(.95) within group(order by elapsed_ms)::numeric,2) as p95_ms
from v7_timings group by scale,scenario order by scale,scenario;
