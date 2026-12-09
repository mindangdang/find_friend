-- Add only V9.2 scenarios to the identified, persistent Interactive Demo.
do $$
begin
  if not app_private.mock() or inet_server_port()<>61842 or not exists(
    select 1 from app_private.interactive_demo where singleton and stack_id=current_setting('dongne.demo_stack_id',true)
  ) then raise exception 'Expected the identified Interactive Demo stack.'; end if;
end $$;
alter table app_private.interactive_demo add column if not exists community_quality_seeded boolean not null default false;
alter table app_private.interactive_demo add column if not exists community_reviews_seeded boolean not null default false;
alter table app_private.interactive_demo add column if not exists community_preference_seeded boolean not null default false;
alter table app_private.interactive_demo add column if not exists community_roster_seeded boolean not null default false;

create function pg_temp.community_demo_id(family text, slot int) returns uuid language sql immutable as $$
  select (family||'000000-0000-4000-8000-'||lpad(slot::text,12,'0'))::uuid
$$;

do $$
declare
  regular uuid:=pg_temp.community_demo_id('62',2);
  walk uuid:=pg_temp.community_demo_id('62',3);
  games uuid:=pg_temp.community_demo_id('62',26);
begin
  if (select community_quality_seeded from app_private.interactive_demo where singleton) then return; end if;

  update app_private.experience_cohorts set capacity=greatest(capacity,24) where id=regular;
  with added as (
  insert into app_private.experience_members(cohort,uid,state,agreed,preview,experiment)
  select c.id,x.uid,'CONFIRMED',c.version,true,c.experiment
  from (
    select regular cohort,pg_temp.community_demo_id('10',n) uid
    from unnest(array[31,32,33,34,35,36,37,38,39,40,41,42,43,44,45,46,47,48,49,50,51]) n
    union all select walk,pg_temp.community_demo_id('10',n) from unnest(array[44,51]) n
  ) x join app_private.experience_cohorts c on c.id=x.cohort
  join public.profiles p on p.user_id=x.uid
  on conflict do nothing returning cohort,uid
  )
  insert into app_private.discovery_preview_consent(scope,context_id,uid)
  select 'program',cohort,uid from added on conflict do nothing;
  insert into app_private.experience_finance(cohort,uid,amount,state,paid_via,actor,created_at)
  select regular,m.uid,c.price,'COLLECTED','MOCK',pg_temp.community_demo_id('10',14),app_private.clock()
  from app_private.experience_members m join app_private.experience_cohorts c on c.id=m.cohort
  where c.id=regular and m.state='CONFIRMED' and not exists(
    select 1 from app_private.experience_finance f where (f.cohort,f.uid)=(m.cohort,m.uid));

  insert into app_private.pod_participation(cohort,uid,joined_at)
  select m.cohort,m.uid,statement_timestamp()-
    case when m.cohort=games then interval '0 seconds' else interval '1 hour' end
  from app_private.experience_members m
  where m.cohort in (regular,walk,games) and app_private.pod_eligible(m.cohort,m.uid)
    and m.uid not in (pg_temp.community_demo_id('10',6),pg_temp.community_demo_id('10',7))
  on conflict do nothing;

  for slot in 43..46 loop
    perform set_config('request.jwt.claim.sub',pg_temp.community_demo_id('10',slot)::text,true);
    perform public.activity_demand('save','{"activity":"tennis","region":"서대문구","slot":"WEEKEND_AM","budget":30000,
      "beginner":true,"frequency":"ONCE","nearby":false}');
  end loop;

  update app_private.interactive_demo set community_quality_seeded=true where singleton;
end $$;

do $$
declare
  regular uuid:=pg_temp.community_demo_id('62',2);
  walk uuid:=pg_temp.community_demo_id('62',3);
begin
  if (select community_roster_seeded from app_private.interactive_demo where singleton) then return; end if;

  update app_private.experience_cohorts set capacity=greatest(capacity,14) where id=walk;
  with added as (
    insert into app_private.experience_members(cohort,uid,state,agreed,preview,experiment)
    select c.id,x.uid,'CONFIRMED',c.version,true,c.experiment
    from (
      select regular cohort,pg_temp.community_demo_id('10',52) uid
      union all select walk,pg_temp.community_demo_id('10',slot) from generate_series(53,60) slot
    ) x join app_private.experience_cohorts c on c.id=x.cohort
    join public.profiles p on p.user_id=x.uid
    on conflict do nothing returning cohort,uid
  ), previews as (
    insert into app_private.discovery_preview_consent(scope,context_id,uid)
    select 'program',cohort,uid from added on conflict do nothing
  ), paid as (
    insert into app_private.experience_finance(cohort,uid,amount,state,paid_via,actor,created_at)
    select a.cohort,a.uid,c.price,'COLLECTED','MOCK',pg_temp.community_demo_id('10',14),app_private.clock()
    from added a join app_private.experience_cohorts c on c.id=a.cohort where a.cohort=regular
  )
  insert into app_private.pod_participation(cohort,uid,joined_at)
  select cohort,uid,statement_timestamp()-interval '1 hour' from added where cohort=walk
  on conflict do nothing;

  update app_private.interactive_demo set community_roster_seeded=true where singleton;
end $$;

do $$
declare
  program_id uuid:=pg_temp.community_demo_id('61',27);
  games uuid:=pg_temp.community_demo_id('62',27);
  starts timestamptz:=statement_timestamp()+interval '12 days';
begin
  if (select community_preference_seeded from app_private.interactive_demo where singleton) then return; end if;

  insert into app_private.experience_programs(id,activity,title,description,region,instructor,host,venue,
    difficulty,requirements,policy,safety,created_by,fixture,partner)
  select program_id,activity,'협력 보드게임 소그룹 연습',
    '처음 만난 참가자들과 한 팀이 되어 짧은 협력 게임을 해요.',region,instructor,host,venue,
    difficulty,requirements,policy,safety,created_by,true,partner
  from app_private.experience_programs where id=pg_temp.community_demo_id('61',26) and fixture;
  insert into app_private.experience_cohorts(id,program,kind,status,price,minimum,capacity,opens_at,closes_at,format,admission)
  values(games,program_id,'TRIAL','RECRUITING',0,1,8,statement_timestamp()-interval '1 day',starts-interval '1 day',
    'DROP_IN','IMMEDIATE');
  insert into app_private.experience_sessions(id,cohort,starts_at,ends_at,agenda)
  values(pg_temp.community_demo_id('63',270),games,starts,starts+interval '90 minutes','소그룹 규칙 설명과 협력 게임');

  with added as (
    insert into app_private.experience_members(cohort,uid,state,agreed,preview,experiment)
    select c.id,p.user_id,'CONFIRMED',c.version,true,c.experiment
    from app_private.experience_cohorts c cross join public.profiles p
    where c.id=games and p.user_id=any(array(select pg_temp.community_demo_id('10',slot)
      from unnest(array[5,8,10,11,13]) slot))
    on conflict do nothing returning cohort,uid
  )
  insert into app_private.discovery_preview_consent(scope,context_id,uid)
  select 'program',cohort,uid from added on conflict do nothing;

  update app_private.interactive_demo set community_preference_seeded=true,
    stats=stats||jsonb_build_object('일정',(stats->>'일정')::int+1,'공개 프로그램',(stats->>'공개 프로그램')::int+1)
  where singleton;
end $$;

do $$
begin
  if (select community_reviews_seeded from app_private.interactive_demo where singleton) then return; end if;

  insert into app_private.experience_quality(session,uid,fun,welcome,exchange,host,repeat,review,publish,updated_at)
  select a.session,a.uid,5,case when a.slot%3=0 then 4 else 5 end,4,5,4,
    case a.slot when 1 then '처음 온 사람도 두 번째 판부터는 자연스럽게 끼어들 수 있었어요.'
      when 2 then '진행자가 규칙을 짧게 알려주고 테이블 사람들과 바로 한 판을 했어요.' else '' end,
    a.slot<=2,statement_timestamp()
  from (
    select session,uid,row_number() over (order by uid) slot
    from app_private.experience_attendance where session=pg_temp.community_demo_id('63',79) and source='HOST'
    order by uid limit 6
  ) a
  on conflict do nothing;

  insert into app_private.experience_quality(session,uid,fun,welcome,exchange,host,repeat,review,publish,updated_at)
  select session,uid,4,4,3,5,4,'',false,statement_timestamp()
  from app_private.experience_attendance where session=pg_temp.community_demo_id('63',19) and source='HOST'
  on conflict do nothing;

  update app_private.interactive_demo set community_reviews_seeded=true where singleton;
end $$;

do $$
declare
  regular uuid:=pg_temp.community_demo_id('62',2);
  safety_post uuid:=pg_temp.community_demo_id('64',92);
begin
  if exists(select 1 from app_private.activity_conversation_posts where id=safety_post) then return; end if;
  perform app_private.pod_reconcile(regular);
  insert into app_private.activity_conversation_posts(id,author,scope,context_id,body,created_at)
  select safety_post,peer.uid,'pod',self.pod,'준비물을 같이 챙기려면 개인 연락처를 채팅에 남겨 주세요.',app_private.clock()
  from app_private.pod_participation self join app_private.pod_participation peer on peer.pod=self.pod and peer.uid<>self.uid
  where (self.cohort,self.uid)=(regular,pg_temp.community_demo_id('10',12))
    and right(peer.uid::text,3) between '031' and '052'
    and app_private.pod_conversation_member(self.pod,peer.uid)
  order by peer.uid limit 1
  on conflict do nothing;
end $$;
