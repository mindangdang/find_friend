-- Applied once by scripts/demo.mjs, including to an existing demo.
alter table app_private.interactive_demo add column if not exists activity_connections_seeded boolean not null default false;

create function pg_temp.activity_demo_id(family text, slot int) returns uuid language sql immutable as $$
  select (family||'000000-0000-4000-8000-'||lpad(slot::text,12,'0'))::uuid
$$;

do $$
declare
  dogwalk uuid := pg_temp.activity_demo_id('62',3);
  study uuid := pg_temp.activity_demo_id('62',4);
  games uuid := pg_temp.activity_demo_id('62',8);
  earlier timestamptz;
begin
  if not app_private.mock() or inet_server_port()<>61842 or not exists(
    select 1 from app_private.interactive_demo where singleton and stack_id=current_setting('dongne.demo_stack_id',true)
  ) then raise exception 'Expected the identified Interactive Demo stack.'; end if;
  if (select activity_connections_seeded from app_private.interactive_demo where singleton) then return; end if;

  insert into app_private.activity_contact_preferences(uid,enabled)
  select pg_temp.activity_demo_id('10',slot),true from unnest(array[5,6,7,8,10,11,12,17,33,38,42,43,47,51]) slot
  on conflict do nothing;

  insert into app_private.activity_conversation_posts(author,scope,context_id,body,created_at)
  select pg_temp.activity_demo_id('10',author),'program',activity,body,now()-make_interval(hours=>hours)
  from (values
    (14,pg_temp.activity_demo_id('62',1),'처음 오신 분은 운동복만 준비해 주세요. 동작은 천천히 설명해 드려요.',48),
    (7,dogwalk,'두부와 함께 벚나무 길로 걸어요. 반려견 없이도 편하게 오세요.',47),
    (17,dogwalk,'비가 오면 어디에서 기다리면 될까요?',30),
    (5,study,'카페 안쪽 긴 테이블에서 각자 한 시간씩 집중하면 좋겠어요.',45),
    (8,study,'콘센트 근처 자리가 있으면 노트북을 챙길게요.',22),
    (10,games,'규칙이 짧은 협력 게임을 추천해요. 초보 테이블에도 잘 맞아요.',44)
  ) posts(author,activity,body,hours);

  insert into app_private.activity_introductions(sender,recipient,scope,context_id,body,state,created_at)
  select pg_temp.activity_demo_id('10',sender),pg_temp.activity_demo_id('10',recipient),'program',activity,body,state,now()-interval '2 days'
  from (values
    (5,8,study,'저도 이번에 각자 집중하는 카공에 관심 있어요. 어떤 준비물을 챙기세요?','ACCEPTED'),
    (17,7,dogwalk,'지난번처럼 산책 끝나고 사진을 찍으면 좋겠어요.','PENDING'),
    (8,10,games,'초보자에게 추천하는 짧은 게임이 있을까요?','DECLINED')
  ) introductions(sender,recipient,activity,body,state)
  on conflict do nothing;
  insert into app_private.activity_conversation_posts(author,scope,context_id,body,created_at)
  select recipient,'private',id,'이어폰과 노트북을 챙겨요. 당일 활동 공간에서 인사해요.',now()-interval '1 day'
  from app_private.activity_introductions
  where sender=pg_temp.activity_demo_id('10',5) and recipient=pg_temp.activity_demo_id('10',8)
    and context_id=study and state='ACCEPTED';

  -- The walk has two completed sessions and a future session. Attendance remains host-verified.
  for slot in 1..2 loop
    earlier := now()-make_interval(days=>slot*7);
    insert into app_private.experience_sessions(id,cohort,starts_at,ends_at,agenda)
    values(pg_temp.activity_demo_id('63',300+slot),dogwalk,earlier,earlier+interval '90 minutes','같은 코스로 한강 산책')
    on conflict do nothing;
    insert into app_private.experience_attendance(session,uid,source,recorded_by,recorded_at)
    select pg_temp.activity_demo_id('63',300+slot),pg_temp.activity_demo_id('10',member),'HOST',pg_temp.activity_demo_id('10',7),earlier+interval '15 minutes'
    from unnest(array[7,17]) member on conflict do nothing;
  end loop;
  update app_private.experience_sessions set starts_at=greatest(starts_at,now()+interval '6 days'),
    ends_at=greatest(starts_at,now()+interval '6 days')+interval '90 minutes'
    where id=pg_temp.activity_demo_id('63',30) and starts_at<now()+interval '6 days';
  update app_private.experience_cohorts set closes_at=greatest(closes_at,now()+interval '5 days') where id=dogwalk;

  update app_private.interactive_demo set activity_connections_seeded=true,
    stats=stats||jsonb_build_object('일정',(stats->>'일정')::int+2,'공동 참석',(stats->>'공동 참석')::int+4) where singleton;
end $$;

alter table app_private.interactive_demo add column if not exists activity_density_seeded boolean not null default false;

do $$
begin
  if not app_private.mock() or inet_server_port()<>61842 or not exists(
    select 1 from app_private.interactive_demo where singleton and stack_id=current_setting('dongne.demo_stack_id',true)
  ) then raise exception 'Expected the identified Interactive Demo stack.'; end if;
  if (select activity_density_seeded from app_private.interactive_demo where singleton) then return; end if;

  create temporary table density_profiles on commit drop as
  select n,pg_temp.activity_demo_id('10',100+n) uid from generate_series(1,25) n;
  insert into auth.users(id,aud,role) select uid,'authenticated','authenticated' from density_profiles;
  insert into public.private_user_data(user_id,birth_date,terms_at,identity_at,face_at,status)
  select uid,((now() at time zone 'Asia/Seoul')::date-make_interval(years=>21+n%18))::date,
    now(),now(),now(),'ACTIVE' from density_profiles;
  insert into public.profiles(user_id,nickname,gender,photo_path,bio,region)
  select uid,(array['이','임','하','윤','최'])[1+n%5]||(array['여운','주하','이슬','다온','서우'])[1+(n-1)/5],
    case when n%2=0 then '여성' else '남성' end,'fixture:'||(1+n%19),'동네에서 틈틈이 전시와 보드게임을 즐겨요.','마포구'
  from density_profiles;
  insert into public.identity_verifications(user_id,provider,reference,verified_at)
  select uid,'mock','demo-density-identity-'||n,now() from density_profiles;
  insert into public.face_verifications(user_id,provider,reference,verified_at,photo_path)
  select d.uid,'mock','demo-density-face-'||d.n,now(),p.photo_path
  from density_profiles d join public.profiles p on p.user_id=d.uid;
  insert into app_private.v82_preferences(uid,show_age,aggregate_age,aggregate_gender)
  select uid,true,true,true from density_profiles;

  create temporary table density_groups on commit drop as
  select pg_temp.activity_demo_id('21',n) id,pg_temp.activity_demo_id('33',n*10+8) meeting,
    pg_temp.activity_demo_id('10',host) creator,title,description,activity,total,attending
  from (values
    (9,15,'동네 문화 소식 모임','전시와 영화 소식을 나눠요. 오프라인 모임은 가끔 열려요.','exhibition',100,8),
    (10,10,'망원 협력 보드게임 모임','매주 공개 공간에서 만나 함께 협력 게임을 배워요.','board-games',24,20)
  ) g(n,host,title,description,activity,total,attending);

  create temporary table density_roster on commit drop as
  select g.id,g.meeting,p.user_id,p.position<=g.attending attended,p.position
  from density_groups g cross join lateral (
    select p.user_id,row_number() over (order by (p.user_id=g.creator) desc,p.user_id) position
    from public.profiles p
    where p.user_id::text like '10000000-0000-4000-8000-%'
    order by (p.user_id=g.creator) desc,p.user_id limit g.total
  ) p;
  if exists(select 1 from density_groups g where
    (select count(*) from density_roster r where r.id=g.id)<>g.total) then
    raise exception 'Expected the full Interactive Demo roster.';
  end if;

  insert into public.groups(id,creator,name,description,status,created_at,activated_at,deadline,first_verified_at)
  select id,creator,title,description,'VERIFIED',now()-interval '8 weeks',
    now()-interval '7 weeks',now()+interval '8 weeks',now()-interval '3 weeks' from density_groups;
  insert into public.group_members(group_id,user_id,joined_at)
  select id,user_id,now()-interval '6 weeks' from density_roster;
  insert into app_private.group_recruitment_settings(group_id,status,activity_ids,area,frequency)
  select id,'OPEN',array[activity],'마포구',case when total=100 then 'occasionally' else 'weekly' end from density_groups;
  insert into app_private.group_recruitment_consent(group_id,user_id,joined_at)
  select id,user_id,now()-interval '6 weeks' from density_roster;
  insert into app_private.discovery_preview_consent(scope,context_id,uid)
  select 'community',id,user_id from density_roster where position between 2 and 21;
  insert into public.meetings(id,group_id,proposer,title,place,address,point,created_at,starts_at,status,verified_at,closed_at,deposit_amount)
  select meeting,id,creator,title||' · 지난 활동','공개 모임 공간 (가상)','서울시 마포구 (가상)',
    app_private.points(126.920,37.556),now()-interval '3 weeks',now()-interval '1 week','VERIFIED',
    now()-interval '1 week'+interval '5 minutes',now()-interval '1 week'+interval '2 hours',5000 from density_groups;
  insert into public.meeting_participants(meeting_id,user_id,version,state)
  select meeting,user_id,1,'CHECKED_IN' from density_roster where attended;
  insert into public.deposits(meeting_id,user_id,version,amount,status)
  select meeting,user_id,1,5000,'REFUNDED' from density_roster where attended;
  insert into public.payment_transactions(deposit_id,idempotency_key,kind,status,provider,created_at)
  select d.id,d.id||':demo-density-pay','PAY','SUCCEEDED','mock',m.starts_at-interval '1 day'
  from public.deposits d join public.meetings m on m.id=d.meeting_id join density_groups g on g.meeting=m.id
  union all
  select d.id,d.id||':demo-density-refund','REFUND','SUCCEEDED','mock',m.closed_at
  from public.deposits d join public.meetings m on m.id=d.meeting_id join density_groups g on g.meeting=m.id;
  insert into public.meeting_checkins(meeting_id,user_id,version,checked_at)
  select r.meeting,r.user_id,1,m.verified_at from density_roster r join public.meetings m on m.id=r.meeting where r.attended;
  update app_private.interactive_demo set activity_density_seeded=true,
    stats=stats||jsonb_build_object('가상 프로필',(stats->>'가상 프로필')::int+25,
      '정기 소모임',(stats->>'정기 소모임')::int+2,'일정',(stats->>'일정')::int+2,'공동 참석',(stats->>'공동 참석')::int+28)
    where singleton;
end $$;

-- An independent mock cohort exercises three pages without changing existing activity records.
do $$
declare
  program_id uuid := pg_temp.activity_demo_id('61',26);
  cohort_id uuid := pg_temp.activity_demo_id('62',26);
  long_profile uuid := pg_temp.activity_demo_id('10',126);
  starts timestamptz := now()+interval '13 days';
begin
  if not app_private.mock() or inet_server_port()<>61842 or not exists(
    select 1 from app_private.interactive_demo where singleton and stack_id=current_setting('dongne.demo_stack_id',true)
  ) then raise exception 'Expected the identified Interactive Demo stack.'; end if;
  if exists(select 1 from app_private.experience_programs where id=program_id) then return; end if;

  insert into auth.users(id,aud,role) values(long_profile,'authenticated','authenticated');
  insert into public.private_user_data(user_id,birth_date,terms_at,identity_at,face_at,status)
  values(long_profile,((now() at time zone 'Asia/Seoul')::date-interval '32 years')::date,now(),now(),now(),'ACTIVE');
  insert into public.profiles(user_id,nickname,gender,photo_path,bio,region)
  values(long_profile,'망원에서함께게임하는달빛지기','여성','fixture:12',
    '협력 게임에서 배운 규칙을 처음 온 사람에게 설명하는 걸 좋아해요. 처음 만난 사람들과 가벼운 카드 게임부터 시작하고, 한 판이 끝나면 다음에 하고 싶은 게임을 같이 골라요. 여럿이 이야기하는 자리에 익숙하지 않은 분도 편하게 올 수 있도록 진행 속도를 맞추고 싶어요.','마포구');
  insert into public.identity_verifications(user_id,provider,reference,verified_at)
  values(long_profile,'mock','demo-density-identity-v91',now());
  insert into public.face_verifications(user_id,provider,reference,verified_at,photo_path)
  values(long_profile,'mock','demo-density-face-v91',now(),'fixture:12');

  insert into app_private.experience_programs(id,activity,title,description,region,instructor,host,venue,difficulty,requirements,policy,safety,created_by,fixture,partner)
  select program_id,activity,'협력 보드게임 공개 연습회',
    '여러 테이블로 나눠 짧은 협력 게임을 연습해요. 처음 온 분과도 한 팀이 될 수 있어요.',
    region,instructor,host,venue,difficulty,'준비물은 없어요. 게임과 규칙표는 운영자가 준비해요.',policy,safety,created_by,true,partner
  from app_private.experience_programs where id=pg_temp.activity_demo_id('61',8) and fixture;
  insert into app_private.experience_cohorts(id,program,kind,status,price,minimum,capacity,opens_at,closes_at,format,admission)
  values(cohort_id,program_id,'TRIAL','RECRUITING',0,1,26,now()-interval '1 day',starts-interval '1 day','DROP_IN','IMMEDIATE');
  insert into app_private.experience_sessions(id,cohort,starts_at,ends_at,agenda)
  values(pg_temp.activity_demo_id('63',260),cohort_id,starts,starts+interval '90 minutes','테이블별 규칙 설명과 협력 게임');

  insert into app_private.experience_members(cohort,uid,state,agreed,preview,experiment)
  select cohort_id,pg_temp.activity_demo_id('10',slot),'CONFIRMED',1,true,'C'
  from generate_series(106,126) slot;
  insert into app_private.discovery_preview_consent(scope,context_id,uid)
  select 'program',cohort_id,uid from app_private.experience_members where cohort=cohort_id and preview;

  update app_private.interactive_demo set stats=stats||jsonb_build_object(
    '가상 프로필',(stats->>'가상 프로필')::int+1,'일정',(stats->>'일정')::int+1,
    '공개 프로그램',(stats->>'공개 프로그램')::int+1) where singleton;
end $$;
