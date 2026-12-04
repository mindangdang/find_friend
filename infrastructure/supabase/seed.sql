-- Local synthetic fixtures only. Hosted migrations leave the mock gate disabled.
insert into app_private.local_fixture_authorization(singleton) values(true) on conflict do nothing;
update app_private.runtime set mock=true;
-- Four participants, one operator and one verified meeting for follow-up scenarios.
do $$
declare
  t timestamptz:=statement_timestamp(); account record; n int; uid uuid; did uuid;
  host constant uuid:='10000000-0000-4000-8000-000000000001';
  gid constant uuid:='20000000-0000-4000-8000-000000000004';
  mid constant uuid:='30000000-0000-4000-8000-000000000004';
begin
  for account in select * from (values
    (1, '지우', '미공개', '마포구', 27, 4, 'book', 'E', '동네 산책과 작은 카페를 좋아해요.'),
    (2, '김서윤', '여성', '마포구', 26, 1, 'show', 'I', '주말에 새로운 카페와 전시를 찾아요.'),
    (3, '이준호', '남성', '서대문구', 28, 2, 'run', 'I', '퇴근 후 한강을 달려요.'),
    (4, '박하린', '여성', '용산구', 27, 3, 'photo', 'I', '필름 카메라를 들고 골목을 걸어요.'),
    (30, '한여름', '여성', '은평구', 35, 19, 'book', null, '콘텐츠와 신고를 검토해요.')
  ) as scenario_users(slot, nickname, gender, region, age, avatar, interest, mode, bio) loop
    uid:=('10000000-0000-4000-8000-'||lpad(account.slot::text,12,'0'))::uuid;
    insert into auth.users(instance_id,id,aud,role,email,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at,confirmation_token,recovery_token,email_change,email_change_token_new,email_change_token_current,phone_change,phone_change_token,reauthentication_token)
    values('00000000-0000-0000-0000-000000000000',uid,'authenticated','authenticated',
      'neighbor'||lpad(account.slot::text,2,'0')||'@example.invalid',t,'{"provider":"email","providers":["email"]}','{}',t,t,'','','','','','','','');
    insert into auth.identities(id,user_id,provider_id,identity_data,provider,last_sign_in_at,created_at,updated_at)
    values(gen_random_uuid(),uid,uid::text,jsonb_build_object('sub',uid::text,'email','neighbor'||lpad(account.slot::text,2,'0')||'@example.invalid'),'email',t,t,t);
    insert into public.private_user_data(user_id,birth_date,terms_at,identity_at,face_at,status,created_at,social_mode,accepting_invites)
    values(uid,((t at time zone 'Asia/Seoul')::date-make_interval(years=>account.age))::date,t,t,t,'ACTIVE',t,account.mode,true);
    insert into public.identity_verifications(user_id,provider,reference,verified_at) values(uid,'mock','seed-identity-'||account.slot,t);
    insert into public.face_verifications(user_id,provider,reference,verified_at,photo_path)
    values(uid,'mock','seed-face-'||account.slot,t,'fixture:'||account.avatar);
    insert into public.profiles(user_id,nickname,gender,photo_path,bio,region,last_active)
    values(uid,account.nickname,account.gender,'fixture:'||account.avatar,account.bio,account.region,t-make_interval(hours=>account.slot));
    if account.slot=30 then
      insert into app_private.admins values(uid);
      continue;
    end if;
    insert into public.user_locations(user_id,point,region)
    values(uid,app_private.points(126.907+0.009*(account.slot-1),37.552+0.003*(account.slot%4)),account.region);
    insert into public.user_interests values(uid,'coffee'),(uid,'walk'),(uid,account.interest);
    perform app_private.mock_transit_routing(uid);
  end loop;

  insert into public.groups(id,creator,name,description,status,created_at,activated_at,deadline,first_verified_at)
  values(gid,host,'우리 동네 전시 모임','함께 보고 느낀 것을 이야기해요.','VERIFIED',
    t-interval '4 days',t-interval '4 days',t+interval '10 days',t-interval '2 days');
  perform app_private.system_message(gid,'모임이 시작됐어요. 반갑게 인사해 주세요!');
  insert into public.meetings(id,group_id,proposer,title,place,address,point,created_at,starts_at,status,verified_at,closed_at,deposit_amount)
  values(mid,gid,host,'전시 보고 커피 한 잔','동네 커뮤니티 카페 (가상)','서울시 마포구 (개발 예시)',
    app_private.points(126.922,37.555),t-interval '3 days',t-interval '2 days','VERIFIED',t-interval '2 days',
    t-interval '2 days'+interval '1 hour',5000);
  for n in 1..4 loop
    uid:=('10000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid;
    insert into public.group_members(group_id,user_id,joined_at) values(gid,uid,t-interval '4 days');
    insert into public.meeting_participants values(mid,uid,1,case when n=3 then 'REVIEW' else 'CHECKED_IN' end);
    insert into public.deposits(meeting_id,user_id,version,amount,status)
    values(mid,uid,1,5000,case when n=3 then 'UNDER_REVIEW' else 'REFUNDED' end) returning id into did;
    insert into public.payment_transactions(deposit_id,idempotency_key,kind,status,provider,created_at)
    values(did,did||':seed-pay','PAY','SUCCEEDED','mock',t-interval '3 days');
    if n<>3 then
      insert into public.meeting_checkins(meeting_id,user_id,version,checked_at) values(mid,uid,1,t-interval '2 days');
      insert into public.payment_transactions(deposit_id,idempotency_key,kind,status,provider,created_at)
      values(did,did||':refund','REFUND','SUCCEEDED','mock',t-interval '2 days');
    end if;
  end loop;
end $$;

insert into app_private.activities(id,source_id,external_id,kind,status,title,summary,category,region,place,address,public_point,
  source_url,starts_at,ends_at,hours,cost_min,cost_max,duration_min,indoors,steps,safety,verified_at,published_at)
values('40000000-0000-4000-8000-000000000010','local-fixture','winter-local-event','EVENT','PUBLISHED','동네 겨울 사진 모임 (가상)',
  '가상의 사진 모임이에요. 개발 환경에서 그룹 초대와 약속 제안을 체험할 수 있어요.','photo','마포구','동네 커뮤니티 카페 (가상)',
  '서울시 마포구 (개발 예시)',app_private.points(126.922,37.555),'https://example.invalid/event',now(),now()+interval '60 days',
  '10:00~18:00 (가상)',0,0,60,true,array['공개 장소에서 만나 인사해요.','각자 찍고 싶은 풍경을 하나 이야기해요.'],
  '개발용 가상 장소예요.',now(),now());
insert into app_private.meeting_activities(meeting_id,activity_id,title,place,address,public_point)
values('30000000-0000-4000-8000-000000000004','40000000-0000-4000-8000-000000000010','동네 겨울 사진 모임 (가상)',
  '동네 커뮤니티 카페 (가상)','서울시 마포구 (개발 예시)',app_private.points(126.922,37.555));
insert into app_private.group_memories(meeting_id,owner_id,note,revisit)
values('30000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000001','전시를 보고 다음에 갈 골목을 함께 골랐어요.',true);
