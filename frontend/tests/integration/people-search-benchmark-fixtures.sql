-- Both fixture loaders run inside the disposable database guard.
create temporary table v82_bench_users as
  select n,gen_random_uuid() as id from generate_series(1,coalesce(nullif(current_setting('dongne.bench_size',true),'')::int,240)) n;
insert into auth.users(id,aud,role) select id,'authenticated','authenticated' from v82_bench_users;
insert into public.private_user_data(user_id,birth_date,terms_at,identity_at,face_at,status)
  select id,case when n%2=0 then date '2001-01-01' else date '1991-01-01' end,now(),now(),now(),'ACTIVE' from v82_bench_users;
insert into public.profiles(user_id,nickname,gender,photo_path,bio,region)
  select id,'가상 러닝 '||n,case when n%2=0 then '여성' else '남성' end,p.photo_path,'검사용 활동 소개','마포구'
  from v82_bench_users cross join public.profiles p where p.user_id='10000000-0000-4000-8000-000000000001';
insert into public.identity_verifications(user_id,provider,reference,verified_at)
  select id,'mock','benchmark-'||id,now() from v82_bench_users;
insert into public.face_verifications(user_id,provider,reference,verified_at,photo_path)
  select u.id,'mock','benchmark-'||u.id,now(),p.photo_path from v82_bench_users u join public.profiles p on p.user_id=u.id;
insert into public.user_locations(user_id,point,region)
  select id,l.point,l.region from v82_bench_users cross join public.user_locations l
  where l.user_id='10000000-0000-4000-8000-000000000001';
select app_private.mock_transit_routing('10000000-0000-4000-8000-000000000001');
insert into public.user_interests(user_id,interest_id) select id,'run' from v82_bench_users;
insert into app_private.v7_preferences(user_id,discoverable) select id,true from v82_bench_users;
insert into app_private.v82_preferences(uid,show_age,aggregate_age,aggregate_gender)
  select id,true,true,true from v82_bench_users;

create temporary table v82_bench_supply as
  select n,gen_random_uuid() as partner,gen_random_uuid() as program,gen_random_uuid() as cohort,
    gen_random_uuid() as previous,gen_random_uuid() as next from generate_series(1,60) n;
insert into app_private.v82_partners(id,kind,status,name,region,introduction,contact,fixture)
  select partner,case when n%2=0 then 'HOST' else 'FACILITY' end,'APPROVED','가상 공급자 '||n,
    '마포구','가상 공급자 소개','로컬 테스트 전용',true from v82_bench_supply;
insert into app_private.v82_partner_members(partner,uid,role)
  select partner,'10000000-0000-4000-8000-000000000002','ADMIN' from v82_bench_supply;
insert into app_private.experience_programs(id,activity,title,description,region,instructor,host,venue,difficulty,requirements,policy,safety,fixture,partner)
  select program,'running','가상 러닝 '||n,'검사용 활동 설명','마포구','가상 강사','가상 진행자','가상 공원','입문','운동화',
    '검사용 취소 기준','검사용 안전 안내',true,partner from v82_bench_supply;
insert into app_private.experience_cohorts(id,program,kind,status,price,minimum,capacity,opens_at,closes_at,format,admission)
  select cohort,program,'SEASON','RECRUITING',0,1,30,app_private.clock()-interval '1 day',
    app_private.clock()+interval '7 days','EXISTING','APPROVAL' from v82_bench_supply;
insert into app_private.experience_sessions(id,cohort,starts_at,ends_at,agenda)
  select previous,cohort,app_private.clock()-interval '3 days',app_private.clock()-interval '3 days'+interval '1 hour','첫 일정' from v82_bench_supply
  union all
  select next,cohort,app_private.clock()+interval '2 days',app_private.clock()+interval '2 days 1 hour','다음 일정' from v82_bench_supply;
insert into app_private.experience_members(cohort,uid,state,agreed,preview,experiment)
  select s.cohort,u.id,'CONFIRMED',1,true,'C' from v82_bench_supply s join v82_bench_users u on u.n>(s.n%10)*24 and u.n<=(s.n%10+1)*24;
insert into app_private.discovery_preview_consent(scope,context_id,uid)
  select 'program',m.cohort,m.uid from v82_bench_supply s join app_private.experience_members m using(cohort);
insert into app_private.experience_attendance(session,uid,source,recorded_by)
  select s.previous,m.uid,'HOST','10000000-0000-4000-8000-000000000002' from v82_bench_supply s
  join app_private.experience_members m using(cohort);
