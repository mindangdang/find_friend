-- Optional experience data for a disposable local database with the five base accounts.
do $fixtures$
declare
  t timestamptz:=app_private.clock();
  seoyun constant uuid:='10000000-0000-4000-8000-000000000002';
  junho constant uuid:='10000000-0000-4000-8000-000000000003';
  harin constant uuid:='10000000-0000-4000-8000-000000000004';
begin
  if not app_private.mock() or (select count(*) from auth.users
    where (id,email) in ((seoyun,'neighbor02@example.invalid'),(junho,'neighbor03@example.invalid'),(harin,'neighbor04@example.invalid')))<>3 then
    raise exception 'V6.2 체험 데이터에는 기본 계정이 있는 별도 로컬 DB가 필요해요.';
  end if;

  insert into app_private.user_intents(id,user_id,title,purpose,combination,timezone,availability,schedule_condition,
    frequency,frequency_condition,intensity,scope,allow_similar,open_to_category,status,starts_at,expires_at,updated_at)
  select id::uuid,owner,title,'hobby',combination,'Asia/Seoul',
    case when slot>0 then jsonb_build_array(jsonb_build_object('weekday',slot,'startTime','15:00','endTime','17:00')) else '[]' end,
    case when slot>0 then 'preferred' else 'flexible' end,frequency,'preferred',intensity,scope,is_similar,false,
    case when scope='private' then 'draft' else 'active' end,
    t-make_interval(days=>case when past then 2 else 0 end),
    t+make_interval(days=>case when past then -1 else 14 end),t
  from (values
    ('62000000-0000-4000-8000-000000000001',seoyun,'퇴근 후 카공과 산책','any',5,'weekly',3,'new',true,false),
    ('62000000-0000-4000-8000-000000000002',junho,'카페 투어 한 번','all',6,'once',2,'new',true,false),
    ('62000000-0000-4000-8000-000000000003',harin,'토요일 러닝','all',6,'weekly',1,'new',false,false),
    ('62000000-0000-4000-8000-000000000004',harin,'나만 보는 카공','all',0,'undecided',3,'private',false,false),
    ('62000000-0000-4000-8000-000000000005',junho,'이미 지난 카공','all',0,'once',3,'new',false,true)
  ) as fixture(id,owner,title,combination,slot,frequency,intensity,scope,is_similar,past)
  on conflict(id) do nothing;

  insert into app_private.user_intent_activities(intent_id,position,activity_id) values
    ('62000000-0000-4000-8000-000000000001',1,'cafe-study'),
    ('62000000-0000-4000-8000-000000000001',2,'walk'),
    ('62000000-0000-4000-8000-000000000002',1,'cafe-tour'),
    ('62000000-0000-4000-8000-000000000003',1,'running'),
    ('62000000-0000-4000-8000-000000000004',1,'cafe-study'),
    ('62000000-0000-4000-8000-000000000005',1,'cafe-study')
  on conflict do nothing;
end
$fixtures$;
