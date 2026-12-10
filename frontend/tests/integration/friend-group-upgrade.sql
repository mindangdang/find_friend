begin;
do $$
declare
  person uuid:='10000000-0000-4000-8000-000000000001';
  room uuid:='20000000-0000-4000-8000-000000000004';
  program_id uuid;
  cohort_id uuid;
  session_id uuid;
  t timestamptz:=app_private.clock();
begin
  assert exists(select 1 from app_private.local_fixture_authorization), 'Expected a disposable seeded database';
  insert into public.messages(group_id,author,body,created_at) values(room,person,'기존 대화',t);
  insert into app_private.experience_programs(activity,title,description,region,instructor,host,venue,difficulty,
    requirements,policy,safety,created_by,fixture)
  values('walk','이전 산책 프로그램','이전 동네 산책입니다.','마포구','산책 강사','산책 모임','공원 앞','입문',
    '운동화 준비','현장 안내','공개 장소',person,true) returning id into program_id;
  insert into app_private.experience_cohorts(program,kind,status,price,minimum,capacity,opens_at,closes_at,payment_notice)
  values(program_id,'TRIAL','COMPLETED',5000,1,8,t-interval '3 days',t-interval '2 days','현장 결제') returning id into cohort_id;
  insert into app_private.experience_sessions(cohort,starts_at,ends_at,agenda)
  values(cohort_id,t-interval '1 day',t-interval '23 hours','함께 산책') returning id into session_id;
  insert into app_private.experience_members(cohort,uid,state,agreed,experiment) values(cohort_id,person,'CONFIRMED',1,'C');
  insert into app_private.experience_finance(cohort,uid,amount,state,paid_via,actor)
  values(cohort_id,person,5000,'COLLECTED','MOCK',person),(cohort_id,person,5000,'REFUNDED','MOCK',person);
  insert into app_private.experience_attendance(session,uid,source,recorded_by) values(session_id,person,'HOST',person);
end $$;
commit;
-- V11 fixture follows.
begin;
do $$
declare
  person uuid:='10000000-0000-4000-8000-000000000001';
  room_id uuid:='20000000-0000-4000-8000-000000000004';
  activity_id uuid:=gen_random_uuid();
  match_id uuid;
begin
  insert into app_private.friend_group_matches(room,state) values(room_id,'ACTIVE') returning id into match_id;
  insert into app_private.friend_group_queue(uid,state,match,min_age,max_age,km,schedule,occupation,purpose,budget,receive)
  values(person,'ACTIVE',match_id,19,35,5,array['WEEKEND'],'student','friend',10000,true);
  insert into app_private.friend_group_offers(match,uid) values(match_id,person);
  insert into app_private.friend_group_activities(id,room,proposer,title,venue,budget,minutes,minimum,options)
  values(activity_id,room_id,person,'기존 산책','공원 입구',0,60,2,array[app_private.clock()+interval '1 day']);
  insert into app_private.friend_group_ballots(activity,uid,choices) values(activity_id,person,array[1]);
  perform app_private.friend_points_record(person,'welcome','upgrade-welcome',match_id,room_id);
end $$;
commit;
-- V11.1 fixture follows.
insert into app_private.program_exchange_plans(cohort,multiple_groups,methods,together)
select c.id,true,array['MIXED'],'산책 뒤 서로의 동네 이야기를 나눠요.'
from app_private.experience_cohorts c join app_private.experience_programs p on p.id=c.program
where p.title='이전 산책 프로그램';
