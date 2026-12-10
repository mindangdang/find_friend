-- Deterministic mock pool. Run through the disposable benchmark entry point only.
update app_private.runtime set test_now='2026-12-10T03:00:00Z' where singleton;
create temporary table friend_benchmark_pool on commit drop as
select n,('94000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid uid,
  :sparse and n%3=0 isolated,
  case when n%2=0 then '마포구' else '서대문구' end region, app_private.clock() fixture_time
from generate_series(1,:pool_size) n;
insert into auth.users(id,aud,role) select uid,'authenticated','authenticated' from friend_benchmark_pool;
insert into public.private_user_data(user_id,birth_date,terms_at,identity_at,face_at,status,created_at)
select uid,((fixture_time at time zone 'Asia/Seoul')::date-make_interval(years=>19+n%10))::date,
  fixture_time,fixture_time,fixture_time,'ACTIVE',fixture_time
from friend_benchmark_pool;
insert into public.profiles(user_id,nickname,gender,photo_path,bio,region,last_active)
select uid,'합성사용자'||n,case when n%2=0 then '여성' else '남성' end,'fixture:1','',region,app_private.clock() from friend_benchmark_pool;
insert into public.identity_verifications(user_id,provider,reference,verified_at)
select uid,'mock','v11-bench-id-'||n,fixture_time from friend_benchmark_pool;
insert into public.face_verifications(user_id,provider,reference,verified_at,photo_path)
select uid,'mock','v11-bench-face-'||n,fixture_time,'fixture:1' from friend_benchmark_pool;
insert into public.user_locations(user_id,point,region)
select uid,app_private.points(126.915+(n%6)*.002+case when isolated then n*.06 else 0 end,
  37.555+(n%7)*.002),region from friend_benchmark_pool;
insert into public.user_interests(user_id,interest_id)
select uid,(array['walk','coffee','book'])[1+n%3] from friend_benchmark_pool;
insert into public.user_blocks(blocker,blocked)
select a.uid,b.uid from friend_benchmark_pool a join friend_benchmark_pool b on b.n=a.n+1 where a.n%7=1;
insert into app_private.friend_group_queue(uid,state,joined_at,min_age,max_age,km,schedule,occupation,purpose,budget,share_basics,share_photo,disclosure_at)
select uid,'WAITING',app_private.clock()-make_interval(mins=>n+case when isolated then 1440 else 0 end),
  case when :sparse and n%5=0 then 21 else 19 end,
  case when :sparse and n%7=0 then 26 else 30 end,
  case when isolated then 1 else 5 end,
  case when isolated then array['WEEKDAY_EVENING'] when n%3=0 then array['WEEKEND'] else array['WEEKDAY_AFTERNOON','WEEKEND'] end,
  case when n%3=0 then 'employee' else 'student' end,'friend',n%4*5000,true,true,app_private.clock() from friend_benchmark_pool;

create temporary table friend_benchmark_timing on commit drop as
select clock_timestamp() starts;
do $$
begin
  perform app_private.friend_group_job();
end $$;
with elapsed as materialized (
  select round((extract(epoch from clock_timestamp()-starts)*1000)::numeric,1) ms from friend_benchmark_timing
), groups as (
  select match,count(*) size from app_private.friend_group_offers group by match
), pairs as (
  select a.match,a.uid first_uid,b.uid second_uid,app_private.discovery_blocked(a.uid,b.uid) blocked,
    app_private.friend_match_fit(a,b,app_private.age(a.uid),app_private.age(b.uid),
    extensions.st_distance(la.point,lb.point)/1000,(select count(*)::int from public.user_interests x
      join public.user_interests y using(interest_id) where x.user_id=a.uid and y.user_id=b.uid),la.region=lb.region) fit
  from app_private.friend_group_queue a join app_private.friend_group_queue b on a.match=b.match and a.uid<b.uid
  join public.user_locations la on la.user_id=a.uid join public.user_locations lb on lb.user_id=b.uid
), people as (
  select uid,avg(fit) score from (
    select first_uid uid,fit from pairs union all select second_uid,fit from pairs
  ) spl group by uid
), group_quality as (
  select match,avg(fit) score,stddev_pop(fit) spread from pairs group by match
)
select jsonb_build_object('pool',:pool_size,'sparse',:sparse,'jobMs',ms,'groups',(select count(*) from groups),'offered',(select sum(size) from groups),
  'offeredPercent',(select round(100.0*sum(size)/:pool_size,1) from groups),
  'waiting',(select count(*) from app_private.friend_group_queue where state='WAITING'),
  'oldestWaitingMinutes',(select round(max(extract(epoch from app_private.clock()-joined_at)/60)) from app_private.friend_group_queue where state='WAITING'),
  'groupSizes',(select jsonb_object_agg(size,n) from (select size,count(*) n from groups group by size) g),
  'meanFit',(select round(avg(fit),3) from pairs),'weakestPair',(select round(min(fit),3) from pairs),
  'weakestPerson',(select round(min(score),3) from people),'weakestGroup',(select round(min(score),3) from group_quality),
  'groupScoreSpread',(select round(stddev_pop(score),3) from group_quality),
  'meanWithinGroupSpread',(select round(avg(spread),3) from group_quality),
  'violations',(select count(*) from pairs where fit is null),'blockedPairs',(select count(*) from pairs where blocked))
from elapsed;

do $$
begin
  assert (select count(*) from app_private.friend_group_queue where state='PROPOSED') between 4 and 100;
  assert not exists(select 1 from app_private.friend_group_offers o join friend_benchmark_pool p using(uid) where p.isolated);
  assert not exists(select 1 from app_private.friend_group_offers group by match having count(*) not between 4 and 6);
  assert not exists(select 1 from app_private.friend_group_offers o join app_private.friend_group_matches m on m.id=o.match
    where m.activation_v113 group by o.match having count(*)<>4);
  assert not exists(select 1 from app_private.friend_group_queue a join app_private.friend_group_queue b
    on a.match=b.match and a.uid<b.uid join public.user_locations la on la.user_id=a.uid
    join public.user_locations lb on lb.user_id=b.uid
    where app_private.friend_match_fit(a,b,app_private.age(a.uid),app_private.age(b.uid),
      extensions.st_distance(la.point,lb.point)/1000,0,la.region=lb.region) is null);
end $$;
