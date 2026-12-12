-- Uses the same synthetic profiles, interests, locations and blocks as the legacy benchmark.
-- Odd-numbered participants are solo and even-numbered participants enter in pairs.
insert into app_private.socialing_units(id,owner,partner,paired,activity,district,purpose,state,joined_at,expires_at)
select a.uid,a.uid,b.uid,b.uid is not null,'boardgame','마포구','friend','WAITING',
  a.fixture_time-make_interval(mins=>a.n),a.fixture_time+interval '7 days'
from friend_benchmark_pool a left join friend_benchmark_pool b on a.n%4=0 and b.n=a.n-2
where a.n%2=1 or a.n%4=0 or a.n%4=2 and not exists(select 1 from friend_benchmark_pool tail where tail.n=a.n+2);
insert into app_private.socialing_preferences(unit,uid,version,windows,formats,genders,budget)
select u.id,p.uid,1,tstzmultirange(tstzrange(t.starts,t.starts+interval '3 hours','[)')),
  case when u.paired then array['2+2','2+1+1'] else array['2+1+1','1+1+1+1'] end,
  array['여성','남성'],p.n%4*5000
from app_private.socialing_units u join friend_benchmark_pool p on p.uid in (u.owner,u.partner)
cross join lateral (select p.fixture_time+interval '3 days'+case when p.isolated then interval '6 hours' else interval '0' end starts) t;

create temp table socialing_benchmark_time on commit drop as select clock_timestamp() starts;
do $$begin perform app_private.socialing_match_batch(); end$$;
with elapsed as materialized (
  select round((extract(epoch from clock_timestamp()-starts)*1000)::numeric,1) ms from socialing_benchmark_time
), groups as (
  select m.match,m.composition,count(o.uid) size from app_private.socialing_matches m join app_private.friend_group_offers o on o.match=m.match
    group by m.match,m.composition
), pairs as (
  select a.match,app_private.socialing_safe_pair(a.uid,b.uid) safe,
    app_private.socialing_fit(x,y,'friend') fit
  from app_private.friend_group_offers a join app_private.friend_group_offers b on a.match=b.match and a.uid<b.uid
  join app_private.socialing_preferences x on x.uid=a.uid join app_private.socialing_preferences y on y.uid=b.uid where x.unit<>y.unit
)
select jsonb_build_object('pool',(select count(*) from friend_benchmark_pool),'jobMs',ms,'groups',(select count(*) from groups),
  'offered',(select coalesce(sum(size),0) from groups),'groupSizes',(select jsonb_object_agg(size,n) from (select size,count(*) n from groups group by size) g),
  'composition',(select jsonb_object_agg(composition,n) from (select composition,count(*) n from groups group by composition) g),
  'meanFit',(select round(avg(fit),3) from pairs),'weakestPair',(select round(min(fit),3) from pairs),
  'violations',(select count(*) from pairs where fit is null or not safe),
  'invalidWindows',(select count(*) from app_private.socialing_matches m
    join app_private.socialing_preferences p on p.unit=any(m.units) where not p.windows @> m.windows)) from elapsed;

do $$begin
  assert not exists(select 1 from app_private.friend_group_offers group by match having count(*)<>4);
  assert not exists(select 1 from app_private.socialing_matches m
    join app_private.socialing_preferences p on p.unit=any(m.units) where not p.windows @> m.windows);
  assert not exists(select 1 from app_private.friend_group_offers a join app_private.friend_group_offers b on a.match=b.match and a.uid<b.uid
    where not app_private.socialing_safe_pair(a.uid,b.uid));
end$$;
