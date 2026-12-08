-- Loaded only by scripts/demo.mjs in the identified Interactive Demo database.
do $$
begin
  if not app_private.mock() or inet_server_port()<>61842
      or current_setting('dongne.demo_stack_id',true) !~ '^[0-9a-f]{64}$'
      or current_setting('dongne.demo_stack_id',true) is null
      or (select count(*) from public.profiles)<>5 then
    raise exception 'Expected the fresh Interactive Demo stack.';
  end if;
end $$;
create table app_private.interactive_demo (
  singleton boolean primary key check(singleton),
  stack_id text not null,
  stats jsonb not null
);
alter table app_private.interactive_demo enable row level security;
revoke all on app_private.interactive_demo from public,anon,authenticated;

create function pg_temp.demo_id(family text, slot int) returns uuid language sql immutable as $$
  select (family||'000000-0000-4000-8000-'||lpad(slot::text,12,'0'))::uuid
$$;

create temp table demo_people on commit drop as
with personas(slot,nickname,age,gender,region,activity,interest,bio) as (values
  (5,'윤하늘',22,'여성','마포구','cafe-study','coffee','학교 근처 카페에서 각자 과제하다가 끝나면 디저트를 나누고 싶어요.'),
  (6,'정다은',25,'여성','마포구','taekwondo','run','퇴근하고 몸을 움직일 곳을 찾고 있어요. 태권도는 처음이고 일단 한 번 체험해 보고 싶어요.'),
  (7,'문여울',27,'여성','마포구','pet-walk','walk','겁 많은 믹스견 두부와 해 질 무렵 산책해요. 강아지 없이 같이 걸어도 좋아요.'),
  (8,'최윤재',24,'남성','마포구','cafe-study','coffee','면접 준비 중이라 평일 오후가 편해요. 두 시간 집중하고 서로 했던 일을 짧게 공유해요.'),
  (9,'한슬기',27,'여성','서대문구','climbing','run','초록색 홀드쯤에서 늘 멈춰요. 처음 오시는 분과 번갈아 연습하는 것도 좋아해요.'),
  (10,'강이안',29,'남성','마포구','board-games','game','복잡한 전략 게임보다는 가볍게 웃고 끝나는 협력 게임을 더 좋아해요.'),
  (11,'배소민',26,'여성','마포구','board-games','game','보드게임은 친구랑 두세 번 해봤어요. 규칙을 천천히 설명하는 모임이면 좋겠어요.'),
  (12,'오지훈',29,'남성','마포구','taekwondo','run','작년부터 주말에 품새를 연습해요. 모임 후에 가볍게 밥 먹는 시간이 좋더라고요.'),
  (13,'송가온',28,'여성','광진구','pottery','show','동네에서 작은 공방을 찾고 있어요. 주말 오후면 시간 맞추기 쉽고 조용한 작업을 좋아해요.'),
  (14,'이도현',36,'남성','마포구','taekwondo','run','성인 초보반을 맡아요. 발차기보다 균형 잡기부터 천천히 연습합니다.'),
  (15,'김모은',32,'여성','마포구','board-games','game','신규 참가자가 섞일 수 있도록 매회 자리를 바꿔요. 진행 시간은 두 시간을 넘기지 않아요.'),
  (16,'전수아',28,'여성','서대문구','climbing','run','평일은 저녁 7시 이후가 편해요. 친해지기보다 꾸준히 취미를 하나 갖고 싶어요.'),
  (17,'유하람',25,'남성','마포구','pet-walk','walk','저녁 바람이 좋은 날에만 짧게 걸어요. 동네 맛집 지도도 조금씩 만들고 있어요.'),
  (18,'도해원',30,'여성','서대문구','pottery','photo','흙을 만지는 시간이 제일 좋아요. 개인 약속은 기존에 만난 친구와만 잡아요.'),
  (19,'박서빈',23,'남성','마포구','exhibition','show','작은 전시를 보고 난 뒤 전시장 근처에서 커피 마시는 걸 좋아해요.'),
  (20,'신민재',31,'남성','서대문구','tennis','run','업무가 일찍 끝나는 금요일이면 테니스 연습을 해요. 입문자와 랠리하면 더 재밌어요.')
)
select *, pg_temp.demo_id('10',slot) uid from personas
union all
select n, x.names[1+n%16]||x.given[1+(n/3)%17], 21+n%19,
  case when n%9=0 then '미공개' when n%2=0 then '남성' else '여성' end,
  case when n%13=0 then '광진구' when n%3=0 then '서대문구' else '마포구' end,
  x.activities[1+n%12], x.interests[1+n%10], x.bio[1+(n/2)%12]||' '||x.time_hint[1+n%5], pg_temp.demo_id('10',n)
from generate_series(31,84) n cross join (values (
  array['박','김','이','윤','온','양','허','문','도','배','남','차','안','구','류','심'],
  array['은결','노을','이현','서랑','예원','하진','가을','재하','해찬','태리','수빈','재영','예담','다인','은준','하온','여원'],
  array['walk','running','cafe-study','food-tour','climbing','tennis','board-games','exhibition','cooking','pottery','reading-club','photography'],
  array['coffee','walk','photo','run','show','book','movie','food','music','game'],
  array['산책을 나갔다 조용한 벤치에 잠깐 앉는 걸 좋아해요.','카페에서 각자 할 일을 하다가 잠깐 쉬어요.','처음 가는 동네에서는 작은 책방부터 찾아요.',
    '새로운 종목을 배워보려고 동네 운동 모임을 찾고 있어요.','서로 요즘 읽은 책 한 권씩 추천하면 좋겠어요.','세 가지 재료만으로 만드는 집밥이 요즘 관심사예요.',
    '혼자 걷다 재미있는 간판을 보면 필름 카메라를 꺼내요.','저녁에 한두 시간 힘차게 운동하는 게 즐거워요.','조용한 카페보다 약간 소란한 게임 테이블을 좋아해요.',
    '맨 처음엔 같이 정한 코스만큼만 가볍게 걸어요.','아직은 서툴지만 손으로 만드는 일이 좋아요.','모험이 필요할 때 한 번도 안 가본 전시를 찾아요.'],
  array['주로 주말 오전이 편해요.','월요일과 수요일 저녁이 좋아요.','첫 만남은 공개된 장소가 편해요.','야근이 없는 날을 골라요.','우선 무료 활동부터 살펴봐요.']
)) x(names,given,activities,interests,bio,time_hint);

-- Extend the curated taxonomy only inside this database. The normal seed and CI keep their small fixtures.
insert into app_private.intent_activities(id,label,category,tags)
select 'taekwondo','성인 태권도',category,array['운동','입문'] from app_private.intent_activities where id='climbing';
insert into app_private.intent_activity_aliases(activity_id,label) values ('taekwondo','태권도'),('taekwondo','퇴근 후 태권도');

insert into auth.users(instance_id,id,aud,role,email,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at,
  confirmation_token,recovery_token,email_change,email_change_token_new,email_change_token_current,phone_change,phone_change_token,reauthentication_token)
select '00000000-0000-0000-0000-000000000000',uid,'authenticated','authenticated',
  case when slot<=20 then 'neighbor'||lpad(slot::text,2,'0')||'@example.invalid' end,
  now(),'{"provider":"email","providers":["email"]}','{}',now(),now(),'','','','','','','','' from demo_people;
insert into auth.identities(id,user_id,provider_id,identity_data,provider,last_sign_in_at,created_at,updated_at)
select gen_random_uuid(),uid,uid::text,jsonb_build_object('sub',uid,'email','neighbor'||lpad(slot::text,2,'0')||'@example.invalid'),
  'email',now(),now(),now() from demo_people where slot<=20;
insert into public.private_user_data(user_id,birth_date,terms_at,identity_at,face_at,status,created_at,social_mode,accepting_invites,age_tolerance)
select uid,((now() at time zone 'Asia/Seoul')::date-make_interval(years=>age))::date,now(),now(),now(),'ACTIVE',
  now()-make_interval(days=>slot%45),case when slot%3=0 then 'I' else 'E' end,slot<>18,
  case when slot in (6,8,12,16) then 6 else 3 end from demo_people;
insert into public.identity_verifications(user_id,provider,reference,verified_at)
select uid,'mock','demo-identity-'||slot,now() from demo_people;
insert into public.face_verifications(user_id,provider,reference,verified_at,photo_path)
select uid,'mock','demo-face-'||slot,now(),'fixture:'||(1+slot%19) from demo_people;
insert into public.profiles(user_id,nickname,gender,photo_path,bio,region,last_active)
select uid,nickname,gender,'fixture:'||(1+slot%19),bio,region,now()-make_interval(hours=>slot%17) from demo_people;
insert into public.user_locations(user_id,point,region)
select uid,app_private.points(case region when '광진구' then 127.075 when '서대문구' then 126.939 else 126.915 end+(slot%5)*.001,
  case region when '광진구' then 37.547 when '서대문구' then 37.568 else 37.552 end+(slot%7)*.001),region from demo_people;
insert into public.user_interests(user_id,interest_id)
select uid,interest from demo_people
union select uid,(array['coffee','walk','food','book','photo'])[1+slot%5] from demo_people;
insert into app_private.v7_preferences(user_id,discoverable,other_activities)
select uid,slot not in (18,72),slot not in (18,72) and slot%5<>0 from demo_people
union all select user_id,true,true from public.profiles where user_id in
  (pg_temp.demo_id('10',1),pg_temp.demo_id('10',2),pg_temp.demo_id('10',3),pg_temp.demo_id('10',4));
insert into app_private.v82_preferences(uid,direct_purpose,show_age,aggregate_age,aggregate_gender)
select uid,case when slot in (7,17) then array['friend','companion','hobby']
  when slot in (5,8) then array['friend','study','conversation'] when slot%4=0 or slot=18 then '{}'::text[]
  else array['hobby','friend'] end,slot%7<>0,slot%7<>0,slot%9<>0 from demo_people;
update public.user_locations set region='마포구',point=app_private.points(126.923,37.557)
where user_id in (pg_temp.demo_id('10',4),pg_temp.demo_id('10',30)) and region not in ('마포구','서대문구','광진구');
update public.profiles set region=l.region from public.user_locations l
where profiles.user_id=l.user_id and profiles.region is distinct from l.region;
select count(app_private.mock_transit_routing(user_id)) from public.user_locations;

insert into app_private.user_intents(id,user_id,title,description,purpose,combination,timezone,schedule_condition,frequency,
  frequency_condition,duration_minutes,region,budget_max,intensity,scope,allow_similar,open_to_category,status,starts_at,expires_at,updated_at)
select pg_temp.demo_id('19',slot),uid,case slot when 7 then '오늘 저녁 두부와 산책' when 17 then '한강 산책 40분'
  when 8 then '주말 카공 두 시간' else left(label||' 같이 해요',60) end,left(bio,240),
  case when a.id='cafe-study' then 'study' else 'friend' end,'any','Asia/Seoul','flexible',
  case when slot%2=0 then 'weekly' else 'occasionally' end,'preferred',case when slot%2=0 then 60 else 90 end,
  region,case when slot%2=0 then 15000 else 35000 end,1,case when slot in (16,18) then 'met' else 'all' end,
  true,false,'active',now()-interval '2 hours',now()+interval '21 days',now()
from demo_people d join app_private.intent_activities a on a.id=d.activity where slot%4<>0 or slot<=20;
insert into app_private.user_intent_activities(intent_id,position,activity_id)
select i.id,1,d.activity from app_private.user_intents i join demo_people d on d.uid=i.user_id;

insert into app_private.v82_partners(id,kind,status,name,region,introduction,contact,applicant,fixture,created_at)
select pg_temp.demo_id('60',n),case when n<=6 then 'FACILITY' else 'HOST' end,
  case n when 12 then 'PENDING' when 13 then 'SUSPENDED' else 'APPROVED' end,
  name||' (가상)',region,'실제 제휴처가 아닌 체험용 가상 운영자입니다. 초보자 환영 프로그램을 진행합니다.',
  '가상 데모 문의',pg_temp.demo_id('10',host),true,now()-interval '6 weeks'
from (values
 (1,'모퉁이 태권도장','마포구',14),(2,'손끝 클라이밍','서대문구',9),(3,'복식 테니스 스튜디오','서대문구',20),
 (4,'좋은 흙 공방','서대문구',18),(5,'저녁식탁 키친','마포구',6),(6,'빛과 골목 사진교실','마포구',4),
 (7,'망원 보드게임 테이블','마포구',15),(8,'해 질 녘 산책회','마포구',7),(9,'노트 한 장','마포구',5),
 (10,'작은 전시 탐험부','마포구',19),(11,'홍제천 한 바퀴','서대문구',16),
 (12,'오후 뜨개모임','광진구',13),(13,'한때 운동실','마포구',17)
) s(n,name,region,host);
insert into app_private.v82_partner_members(partner,uid,role)
select id,applicant,'ADMIN' from app_private.v82_partners where fixture;

create temp table demo_supply on commit drop as
select * from (values
 (1,1,'taekwondo','퇴근 후 성인 태권도','기본 자세와 가벼운 발차기를 짝과 연습해요. 도복 없이 운동복으로 참여할 수 있어요.',10000,'TRIAL','APPROVAL_PAYMENT',14,2),
 (2,1,'taekwondo','성인 태권도 정기반','일주일에 한 번, 네 번 만나 같은 사람들과 품새를 연습하는 반이에요.',120000,'EXISTING','APPROVAL_PAYMENT',16,6),
 (3,8,'pet-walk','저녁 강아지 산책','강아지와 함께 쉬어가는 짧은 산책이에요. 반려견 없이 참여해도 괜찮아요.',0,'DROP_IN','IMMEDIATE',6,1),
 (4,9,'cafe-study','주말 카공 두 시간','각자 할 일을 챙겨 와요. 두 번 집중하고 마지막에 오늘 한 일을 한 줄만 나눠요.',0,'DROP_IN','IMMEDIATE',8,4),
 (5,10,'food-tour','퇴근 후 동네 맛집 탐방','한 메뉴씩 나눠 먹고 근처 차 마실 곳을 찾아요. 식비는 현장에서 각자 부담해요.',0,'DROP_IN','APPROVAL',6,3),
 (6,2,'climbing','초보 클라이밍 체험','장비 설명을 듣고 낮은 벽에서 발 디디는 방법을 배워요. 첫 참가자도 함께해요.',20000,'TRIAL','APPROVAL_PAYMENT',10,4),
 (7,3,'tennis','테니스 첫 랠리','라켓 잡는 방법부터 천천히 익히고 짧게 랠리해요. 대여 라켓이 있어요.',30000,'TRIAL','PAYMENT',8,5),
 (8,7,'board-games','망원 보드게임 저녁','가벼운 협력 게임 한 판과 추리 게임 한 판을 골라요. 첫 게임은 진행자가 설명해요.',8000,'EXISTING','APPROVAL_PAYMENT',16,2),
 (9,11,'running','홍제천 저녁 러닝크루','3km를 천천히 달려요. 기록보다 서로 대화할 수 있는 속도를 맞춰요.',0,'EXISTING','IMMEDIATE',9,3),
 (10,10,'exhibition','주말 작은 전시 탐방','작가 두 명의 작업을 감상하고 기억에 남은 작품을 공유해요. 입장료가 포함돼요.',15000,'NEW_COHORT','PAYMENT',8,6),
 (11,5,'cooking','두 사람이 만드는 저녁','제철 채소로 파스타와 곁들임을 만들고 같이 먹어요. 알레르기 정보를 먼저 확인해요.',35000,'DROP_IN','PAYMENT',8,5),
 (12,4,'pottery','첫 도자기 찻잔 만들기','손으로 흙을 빚어 매일 쓰고 싶은 작은 컵을 만들어요. 가마 소성을 포함해요.',30000,'TRIAL','PAYMENT',7,8),
 (13,9,'reading-club','일요일 한 문단 독서모임','각자 책을 읽고 다시 보고 싶은 문장 한 줄을 가져오면 돼요.',0,'EXISTING','IMMEDIATE',7,7),
 (14,6,'photography','망원 골목 사진 출사','오후 빛을 따라 골목을 걸으며 사진 세 컷을 남겨요. 스마트폰으로도 충분해요.',0,'DROP_IN','IMMEDIATE',8,9),
 (15,10,'exhibition','주말 문화탐험부 새 기수','두 주 동안 전시와 독립영화관을 함께 찾아요. 참가비에 첫 전시 입장이 포함돼요.',15000,'NEW_COHORT','APPROVAL_PAYMENT',10,11),
 (16,1,'taekwondo','성인 태권도 자세 복습','기본 서기와 중심 잡는 법을 다시 연습해요. 지난 체험에 참석한 분들도 함께해요.',10000,'DROP_IN','PAYMENT',10,12),
 (17,7,'board-games','토요일 추리 보드게임','역할이 있는 짧은 추리 게임을 골라 진행해요. 이 회차는 모집이 마감됐어요.',8000,'DROP_IN','PAYMENT',6,1),
 (18,2,'climbing','발 디딤 연습 클라이밍','암벽에서 발을 바꾸는 동작을 차근차근 익혀요. 현재 정원이 모두 찬 회차예요.',20000,'DROP_IN','PAYMENT',4,8),
 (19,11,'running','주말 홍제천 아침 달리기','춥거나 비가 오면 출발 전에 일정을 조정해요. 운동 뒤 따뜻한 차를 마셔요.',0,'EXISTING','IMMEDIATE',12,10),
 (20,8,'walk','빗소리 듣는 동네 산책','비 예보가 약한 날 짧게 걸어요. 미끄러운 길을 피해 밝은 큰길을 이용해요.',0,'DROP_IN','IMMEDIATE',6,14),
 (21,9,'cafe-study','평일 오전 자율 카공','작업을 시작하기 어려운 분이 함께 자리에 앉는 모임이에요. 음료는 각자 주문해요.',0,'DROP_IN','IMMEDIATE',6,14),
 (22,6,'photography','초보 야간 사진 수업','움직이는 불빛을 찍고 지나치게 어둡지 않은 구도를 찾아요.',18000,'TRIAL','PAYMENT',8,17),
 (23,4,'pottery','도예 공방 지난 체험','작은 접시로 시작해 흙의 질감을 익혔던 지난 회차예요.',30000,'TRIAL','PAYMENT',10,-12),
 (24,1,'taekwondo','성인 태권도 첫 체험 지난 회차','정기반을 알아보기 전에 기초 동작을 천천히 연습했던 지난 회차예요.',10000,'TRIAL','PAYMENT',14,-8),
 (25,1,'taekwondo','함께 연습하는 태권도 후속 반','함께 참석했던 사람들과 기본 동작을 네 번 더 연습해요.',40000,'FOLLOWUP','AFTER_TRIAL',10,10)
) p(n,partner,activity,title,description,price,format,admission,capacity,days);
insert into app_private.experience_programs(id,activity,title,description,region,instructor,host,venue,difficulty,requirements,policy,safety,created_by,fixture,partner)
select pg_temp.demo_id('61',s.n),s.activity,s.title,s.description,p.region,f.nickname,p.name,p.name||' · 공개 모임 공간','처음부터 가능',
  '편한 복장으로 오세요. 활동에 필요한 준비물은 운영자가 신청 후 안내해요.','시작 하루 전까지 취소 요청을 받아요. 데모에는 실제 결제가 없어요.',
  '공개된 모임 공간에서 진행해요. 불편한 점이 있으면 담당 운영자에게 알려 주세요.',p.applicant,true,p.id
from demo_supply s join app_private.v82_partners p on p.id=pg_temp.demo_id('60',s.partner) join public.profiles f on f.user_id=p.applicant;
insert into app_private.experience_cohorts(id,program,source,kind,status,price,minimum,capacity,opens_at,closes_at,payment_notice,format,admission)
select pg_temp.demo_id('62',n),pg_temp.demo_id('61',n),case when n=25 then pg_temp.demo_id('62',24) end,
  case when format in ('EXISTING','NEW_COHORT','FOLLOWUP') then 'SEASON' else 'TRIAL' end,
  case when days<0 then 'COMPLETED' when n=17 then 'CLOSED' else 'RECRUITING' end,price,1,capacity,
  now()+make_interval(days=>least(days-16,-2)),now()+make_interval(days=>least(days-1,15),hours=>case when n=3 then 12 else 0 end),
  case when price>0 then '가상 현장 수납을 운영 계정에서 확인해요.' else '' end,format,admission from demo_supply order by n;
insert into app_private.experience_sessions(id,cohort,starts_at,ends_at,agenda)
select pg_temp.demo_id('63',s.n*10+k),pg_temp.demo_id('62',s.n),t.when_at,t.when_at+interval '90 minutes',
  case k when 0 then s.title when 1 then '같은 장소에서 다음 회차 진행' else '다시 모여 활동 마무리' end
from demo_supply s cross join lateral generate_series(case when s.n in (2,8,9,13,19) then -1 else 0 end,
  case when s.format in ('EXISTING','NEW_COHORT','FOLLOWUP') then 2 else 0 end) k
cross join lateral (select (now() at time zone 'Asia/Seoul')::date+s.days as tentative_day) d
cross join lateral (select case when s.n in (4,10,15,17,19) then (6-extract(isodow from d.tentative_day)::int+7)%7
  when s.n=13 then (7-extract(isodow from d.tentative_day)::int)%7 else 0 end as weekday_shift) w
cross join lateral (select (d.tentative_day+make_interval(days=>w.weekday_shift+k*7)+
  make_interval(hours=>case when s.n in (4,7,10,13,14,19,21) then 14 else 19 end)) at time zone 'Asia/Seoul' when_at) t;

create temp table demo_roster on commit drop as
select n,slot,state,preview from (values
 (1,12,'CONFIRMED',true),(1,32,'CONFIRMED',false),(1,34,'APPROVAL_PENDING',false),(1,35,'PAYMENT_PENDING',false),
 (1,36,'CANCELLED',false),(2,12,'CONFIRMED',true),(2,6,'CONFIRMED',false),
 (3,7,'CONFIRMED',true),(3,17,'CONFIRMED',true),(4,8,'CONFIRMED',true),
 (6,9,'CONFIRMED',true),(6,37,'CONFIRMED',true),(9,16,'CONFIRMED',true),
 (13,5,'CONFIRMED',true),(19,41,'CONFIRMED',true),(23,18,'CONFIRMED',true),
 (24,6,'CONFIRMED',true),(24,12,'CONFIRMED',true),(24,19,'CONFIRMED',true),(24,39,'CONFIRMED',true),
 (25,6,'OFFERED',false),(25,12,'OFFERED',false)
) m(n,slot,state,preview)
union all select 8,n,'CONFIRMED',true from unnest(array[10,33,38,42,43,44,45,47,51,53,54,55]) n
union all select 18,n,'CONFIRMED',true from unnest(array[9,40,42,44]) n;
insert into app_private.experience_members(cohort,uid,state,agreed,hold_until,preview,experiment)
select pg_temp.demo_id('62',n),pg_temp.demo_id('10',slot),state,
  case when state='OFFERED' then null else 1 end,case when state in ('OFFERED','APPROVAL_PENDING','PAYMENT_PENDING')
    then now()+interval '28 days' end,preview,'C' from demo_roster;
insert into app_private.discovery_preview_consent(scope,context_id,uid)
select 'program',pg_temp.demo_id('62',n),pg_temp.demo_id('10',slot) from demo_roster where preview and n<23;
insert into app_private.experience_finance(cohort,uid,amount,state,paid_via,actor,created_at)
select pg_temp.demo_id('62',m.n),pg_temp.demo_id('10',m.slot),s.price,'COLLECTED','MOCK',p.applicant,
  least(now()-interval '3 hours', (select min(starts_at) from app_private.experience_sessions
    where cohort=pg_temp.demo_id('62',m.n))-interval '2 hours')
from demo_roster m join demo_supply s using (n) join app_private.v82_partners p on p.id=pg_temp.demo_id('60',s.partner)
where s.price>0 and m.state in ('CONFIRMED','CANCELLED');
insert into app_private.experience_finance(cohort,uid,amount,state,paid_via,actor,created_at)
values(pg_temp.demo_id('62',1),pg_temp.demo_id('10',36),10000,'REFUND_PENDING','MOCK',pg_temp.demo_id('10',14),now()-interval '1 hour');
insert into app_private.experience_events(cohort,actor,event,fixture,created_at)
select pg_temp.demo_id('62',m.n),pg_temp.demo_id('10',m.slot),'confirmed',true,
  least(now()-interval '3 hours',min(s.starts_at)-interval '20 minutes')
from demo_roster m join app_private.experience_sessions s on s.cohort=pg_temp.demo_id('62',m.n)
where m.state='CONFIRMED' group by m.n,m.slot;
insert into app_private.experience_attendance(session,uid,source,recorded_by,recorded_at)
select a.id,pg_temp.demo_id('10',m.slot),'HOST',p.applicant,a.starts_at+interval '15 minutes'
from demo_roster m join demo_supply s using(n)
join app_private.experience_sessions a on a.cohort=pg_temp.demo_id('62',m.n)
join app_private.v82_partners p on p.id=pg_temp.demo_id('60',s.partner)
where a.ends_at<now() and m.state='CONFIRMED' and m.slot not in (39,49,53,57);
insert into app_private.experience_choices(scope,phase,owner,peer)
values (pg_temp.demo_id('63',240),'AFTER',pg_temp.demo_id('10',6),pg_temp.demo_id('10',12)),
       (pg_temp.demo_id('63',240),'AFTER',pg_temp.demo_id('10',12),pg_temp.demo_id('10',6));
insert into app_private.experience_followup_preferences(session,uid,activity,available_from,available_to,budget,style,mode,partner)
select pg_temp.demo_id('63',240),pg_temp.demo_id('10',pair.owner),'taekwondo',now(),now()+interval '28 days',50000,
  'CONTINUE','PREFERRED',pg_temp.demo_id('10',pair.peer) from (values (6,12),(12,6)) pair(owner,peer);
insert into app_private.experience_wishes(uid,activity,region)
values(pg_temp.demo_id('10',13),'pottery','광진구'),(pg_temp.demo_id('10',5),'cafe-study','마포구');

create temp table demo_groups on commit drop as
select * from (values
 (1,15,'망원 주중 보드게임','두 게임만 골라서 가볍게 해요. 한 달에 두 번 모입니다.','board-games','마포구',array[15,10,33,38,45]),
 (2,7,'두부와 한강 산책','반려견과 저녁 공기를 쐬어요. 걷기만 해도 괜찮아요.','pet-walk','마포구',array[7,17,44,51]),
 (3,5,'주말 카공 자리','카페에서 따로 집중하고, 끝나면 기분 전환으로 산책해요.','cafe-study','마포구',array[5,8,35]),
 (4,16,'홍제천 천천히 러닝','산책과 러닝의 중간 정도로 뛰어요. 처음 운동하시는 분 환영이에요.','running','서대문구',array[16,42,54,66]),
 (5,19,'작은 전시 탐험부','한 달에 한 번 전시에 가고 각자 좋았던 장면을 나눠요.','exhibition','마포구',array[19,4,41]),
 (6,12,'토요일 품새 복습','가벼운 스트레칭부터 시작해요. 동작을 천천히 반복해요.','taekwondo','마포구',array[12,6,32]),
 (7,9,'처음 오르는 벽','낮은 벽에서 기초 동작을 연습하는 작은 동네 모임이에요.','climbing','서대문구',array[9,18,48]),
 (8,18,'흙 위에 그림','찻잔과 작은 접시에 무늬를 그려요. 한 달에 한 번 모여요.','pottery','서대문구',array[18,39,60])
) g(n,host,name,description,activity,region,members);
insert into public.groups(id,creator,name,description,status,created_at,activated_at,deadline,first_verified_at)
select pg_temp.demo_id('21',n),pg_temp.demo_id('10',host),name,description,'VERIFIED',
  now()-interval '49 days',now()-interval '48 days',now()+interval '60 days',now()-interval '14 days' from demo_groups;
insert into public.group_members(group_id,user_id,joined_at)
select pg_temp.demo_id('21',n),pg_temp.demo_id('10',slot),now()-interval '42 days' from demo_groups cross join lateral unnest(members) slot;
insert into app_private.group_recruitment_settings(group_id,status,activity_ids,area,frequency)
select pg_temp.demo_id('21',n),case when n=8 then 'PAUSED' else 'OPEN' end,array[activity],region,'weekly' from demo_groups;
insert into app_private.group_recruitment_consent(group_id,user_id,joined_at)
select group_id,user_id,joined_at from public.group_members where group_id in (select pg_temp.demo_id('21',n) from demo_groups);
insert into app_private.discovery_preview_consent(scope,context_id,uid)
select 'community',pg_temp.demo_id('21',n),pg_temp.demo_id('10',slot) from demo_groups cross join lateral unnest(members) slot
where slot%2=0 or slot=host;

insert into public.meetings(id,group_id,proposer,title,place,address,point,created_at,starts_at,status,verified_at,closed_at,deposit_amount)
select pg_temp.demo_id('33',n*10+k),pg_temp.demo_id('21',n),pg_temp.demo_id('10',host), name||' · '||case k when 1 then '첫 모임' when 2 then '두 번째 모임' else '다음 모임' end,
  '가상 커뮤니티 공간','서울시 '||region||' (가상)',app_private.points(126.920,37.556),
  now()-interval '32 days',t.when_at,case when k<=2 then 'VERIFIED' else 'CONFIRMED' end,
  case when k<=2 then t.when_at+interval '10 minutes' end,case when k<=2 then t.when_at+interval '2 hours' end,5000
from demo_groups cross join generate_series(1,3) k
cross join lateral (select now()+make_interval(days=>k*12-30+n%3,hours=>n*2) as when_at) t;
insert into public.meeting_participants(meeting_id,user_id,version,state)
select pg_temp.demo_id('33',n*10+k),pg_temp.demo_id('10',slot),1,
  case when k=3 then 'ATTENDING' when n=8 and slot<>host then 'NO_SHOW' else 'CHECKED_IN' end
from demo_groups cross join generate_series(1,3) k cross join lateral unnest(members) slot;
insert into public.deposits(meeting_id,user_id,version,amount,status)
select p.meeting_id,p.user_id,1,5000,case p.state when 'ATTENDING' then 'HELD' when 'NO_SHOW' then 'FORFEITED' else 'REFUNDED' end
from public.meeting_participants p join public.meetings m on m.id=p.meeting_id
join demo_groups g on m.group_id=pg_temp.demo_id('21',g.n);
insert into public.payment_transactions(deposit_id,idempotency_key,kind,status,provider,created_at)
select d.id,d.id||':demo-pay','PAY','SUCCEEDED','mock',least(now(),m.starts_at-interval '1 day')
from public.deposits d join public.meetings m on m.id=d.meeting_id join demo_groups g on m.group_id=pg_temp.demo_id('21',g.n)
union all
select d.id,d.id||':demo-refund','REFUND','SUCCEEDED','mock',m.closed_at
from public.deposits d join public.meetings m on m.id=d.meeting_id join demo_groups g on m.group_id=pg_temp.demo_id('21',g.n)
where d.status='REFUNDED';
insert into public.meeting_checkins(meeting_id,user_id,version,checked_at)
select p.meeting_id,p.user_id,1,m.verified_at from public.meeting_participants p join public.meetings m on m.id=p.meeting_id
join demo_groups g on m.group_id=pg_temp.demo_id('21',g.n) where p.state='CHECKED_IN';

insert into app_private.v7_proposals(id,host,direct_peer,activity,purpose,venue,starts_at,ends_at,budget,deposit_amount,
  min_people,max_people,open,request_id,status,created_at,expires_at,verified_at)
select pg_temp.demo_id('34',n),pg_temp.demo_id('10',initiator),pg_temp.demo_id('10',recipient),activity,purpose,
  'mangwon',now()+make_interval(days=>days),now()+make_interval(days=>days,hours=>1),0,0,2,2,false,
  gen_random_uuid(),state,now()+make_interval(days=>least(-1,days-3)),now()+make_interval(days=>days,hours=>-1),
  case when days<0 then now()+make_interval(days=>days,mins=>8) end
from (values(1,17,7,'pet-walk','friend',3,'PROPOSED'),(2,6,12,'walk','friend',-4,'CONFIRMED'),
  (3,8,5,'cafe-study','study',-9,'CONFIRMED')) p(n,initiator,recipient,activity,purpose,days,state);
insert into app_private.v7_participants(proposal_id,user_id,status,consent_version,checked_at)
select id,uid,case when verified_at is null and uid=direct_peer then 'INVITED' else 'JOINED' end,
  case when verified_at is not null or uid=host then 1 end,verified_at
from app_private.v7_proposals cross join lateral unnest(array[host,direct_peer]) uid where id in
  (pg_temp.demo_id('34',1),pg_temp.demo_id('34',2),pg_temp.demo_id('34',3));
insert into app_private.v7_repeat_interest(owner,peer)
values(pg_temp.demo_id('10',6),pg_temp.demo_id('10',12)),(pg_temp.demo_id('10',12),pg_temp.demo_id('10',6));
insert into public.user_blocks(blocker,blocked) values(pg_temp.demo_id('10',17),pg_temp.demo_id('10',38));
insert into app_private.v82_saved_people(owner,peer)
values (pg_temp.demo_id('10',11),pg_temp.demo_id('10',10)),(pg_temp.demo_id('10',6),pg_temp.demo_id('10',12));
insert into app_private.social_stories(user_id,text,scope,created_at,expires_at)
select pg_temp.demo_id('10',slot),body,scope,now(),now()+interval '24 hours'
from (values(7,'두부랑 해 지기 전에 한강 쪽 걸어요.','all'),
 (8,'이번 주말 카공하고 서로 오늘의 할 일을 한 줄씩 나눠요.','all'),
 (12,'이번 주는 태권도 첫 품새를 끝까지 해보고 싶어요.','met'),
 (19,'작은 독립 전시 같이 보고 기억에 남은 장면 하나씩 이야기해요.','all')) v(slot,body,scope);
insert into public.notifications(user_id,title,body,path,created_at,push_processed_at)
values(pg_temp.demo_id('10',7),'함께 산책하자는 제안이 왔어요','하람님이 보낸 한강 산책 제안을 확인하세요.','/meetings',now(),now()),
 (pg_temp.demo_id('10',6),'태권도 후속 반 제안','지난 체험에서 만난 사람들과 다음 수업을 신청할 수 있어요.','/meetings',now(),now());

insert into app_private.interactive_demo values(true,current_setting('dongne.demo_stack_id'),jsonb_build_object(
  '가상 프로필',(select count(*) from public.profiles),
  '선택 계정',21,'생활권',(select count(distinct region) from public.user_locations),
  '시설',6,'승인 모임장',5,'공개 프로그램',(select count(*) from demo_supply where n<>25),
  '정기 소모임',(select count(*) from demo_groups),
  '일정',(select count(*) from app_private.experience_sessions)+(select count(*) from public.meetings)+(select count(*) from app_private.v7_proposals),
  '공동 참석',(select count(*) from app_private.experience_attendance)+(select count(*) from public.meeting_checkins)));
