-- Local synthetic fixtures only. Hosted migrations leave the mock gate disabled.
insert into app_private.local_fixture_authorization(singleton) values(true) on conflict do nothing;
update app_private.runtime set mock=true;
do $$
declare t timestamptz:=statement_timestamp(); n int; uid uuid; a uuid; b uuid; c uuid; host uuid; gid uuid; mid uuid; did uuid; version int:=1;
  names text[]:=array['지우','김서윤','이준호','박하린','최도윤','윤채원','한서진','정현우','이나은','신유진','오시우','민예준','배수아','임지호','백은서','권이안','전하윤','허다인','홍유나','송현준','조유민','나정우','문지아','양수현','성도현','류민지','서예린','최태윤','정유나','한여름'];
  regions text[]:=array['마포구','마포구','서대문구','용산구','영등포구','은평구'];
  bios text[]:=array['동네 산책을 좋아해요. 주말엔 작은 카페를 찾아다녀요.','주말마다 새로운 카페와 전시를 찾아요. 편하게 산책할 친구를 만나고 싶어요!','퇴근 후 한강 러닝, 주말엔 동네 빵집 탐방해요.','필름 카메라를 들고 골목을 걸어요. 같이 전시 보러 가요!','요즘은 작은 서점과 새로운 맛집을 찾고 있어요.','가볍게 커피 한 잔 하고 동네를 걸어 봐요.'];
  slot_age int; photo text;
begin
  for n in 1..30 loop
    uid := ('10000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid;
    insert into auth.users(instance_id,id,aud,role,email,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at,confirmation_token,recovery_token,email_change,email_change_token_new,email_change_token_current,phone_change,phone_change_token,reauthentication_token)
      values('00000000-0000-0000-0000-000000000000',uid,'authenticated','authenticated','neighbor'||lpad(n::text,2,'0')||'@example.invalid',t,
        '{"provider":"email","providers":["email"]}','{}',t,t,'','','','','','','','');
    insert into auth.identities(id,user_id,provider_id,identity_data,provider,last_sign_in_at,created_at,updated_at)
      values(gen_random_uuid(),uid,uid::text,jsonb_build_object('sub',uid::text,'email','neighbor'||lpad(n::text,2,'0')||'@example.invalid'),'email',t,t,t);
    slot_age := case n when 2 then 26 when 3 then 28 when 4 then 27 when 5 then 30 when 6 then 31
      else case when n>=20 then 35+n%5 else 26+n%4 end end;
    photo := 'fixture:'||(case when n=1 then 4 when n<=4 then n-1 when n<=19 then n else 19 end);
    insert into public.private_user_data(user_id,birth_date,terms_at,identity_at,face_at,status,created_at,social_mode,accepting_invites)
    values(uid,((t at time zone 'Asia/Seoul')::date-make_interval(years=>slot_age))::date,t,
      case when n<>9 then t end,case when n<>9 and n<>10 then t end,case when n in (9,10) then 'PENDING' else 'ACTIVE' end,t,
      case when n in (1,13) then 'E' when n not in (9,10,30) then 'I' end,n<>14);
    if n<>9 then insert into public.identity_verifications(user_id,provider,reference,verified_at) values(uid,'mock','seed-identity-'||n,t); end if;
    if n not in (9,10) then insert into public.face_verifications(user_id,provider,reference,verified_at,photo_path) values(uid,'mock','seed-face-'||n,t,photo); end if;
    insert into public.profiles(user_id,nickname,gender,photo_path,bio,region,last_active)
      values(uid,names[n],case when n in (2,4,6,8,9,10,13,15,17,18,19,23,26,27,29,30) then '여성' when n=1 then '미공개' else '남성' end,
        photo,bios[case when n<=6 then n else 5+n%2 end],regions[1+((n-1)%6)],t-make_interval(hours=>n));
    insert into public.user_locations(user_id,point,region) values(uid,app_private.points(126.907+0.009*(n-1),37.552+0.003*(n%4)),regions[1+((n-1)%6)]);
    insert into public.user_interests values(uid,'coffee'),(uid,'walk'),(uid,case when n=3 then 'run' when n=4 then 'photo' when n%2=0 then 'show' else 'book' end);
    perform app_private.mock_transit_routing(uid);
  end loop;
  update public.transit_time_cache set minutes=90 where (from_id,to_id) in (
    ('10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000007'),
    ('10000000-0000-4000-8000-000000000007','10000000-0000-4000-8000-000000000001'));
  update public.transit_time_cache set minutes=91 where from_id='10000000-0000-4000-8000-000000000008' and to_id='10000000-0000-4000-8000-000000000001';
  a:='10000000-0000-4000-8000-000000000001'; b:='10000000-0000-4000-8000-000000000002'; c:='10000000-0000-4000-8000-000000000003';
  host:='10000000-0000-4000-8000-000000000013';
  insert into public.user_blocks values('10000000-0000-4000-8000-000000000011',a,t);
  insert into app_private.admins values('10000000-0000-4000-8000-000000000030');
  for n in 1..5 loop
    gid:=('20000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid;
    insert into public.groups(id,creator,name,description,status,created_at,activated_at,deadline,first_verified_at) values
      (gid,case when n=1 then host else a end,(array['연남동 골목 산책','토요일 독서 산책','한강 커피 산책','우리 동네 전시 모임','겨울 보드게임 모임'])[n],
       (array['서로 좋아하는 골목을 나눠요.','책과 커피가 있는 느린 주말.','카페에 모여 이야기하고 한강을 걸어요.','함께 보고 느낀 것을 이야기해요.','가벼운 보드게임을 함께 해요.'])[n],
       (array['FORMING','ACTIVE','MEETING_SCHEDULED','VERIFIED','EXPIRED'])[n],t-make_interval(days=>n),
       case when n>1 then t-make_interval(days=>case when n=5 then 18 else n end) end,
       case when n>1 then t+make_interval(days=>case when n=5 then -4 else 14-n end) end,
       case when n=4 then t-interval '2 days' end);
    if n=1 then
      insert into public.group_members(group_id,user_id,joined_at) values(gid,host,t);
      insert into public.group_invitations(group_id,invitee,sender,created_at) values(gid,b,host,t),(gid,c,host,t);
      perform app_private.notice(b,'새 모임 초대','연남동 골목 산책','/groups');
    else
      insert into public.group_members(group_id,user_id,joined_at) values(gid,a,t-interval '1 day'),(gid,b,t-interval '1 day'),(gid,c,t-interval '1 day');
      perform app_private.system_message(gid,case when n=5 then '첫 만남 기간이 끝났어요.' else '모임이 시작됐어요. 반갑게 인사해 주세요!' end);
    end if;
    if n in (3,4) then
      mid:=('30000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid;
      insert into public.meetings(id,group_id,proposer,title,place,address,point,created_at,starts_at,status,verified_at,closed_at,deposit_amount) values
        (mid,gid,a,case when n=3 then '주말 한강 커피 산책' else '전시 보고 커피 한 잔' end,'동네 커뮤니티 카페 (가상)','서울시 마포구 (개발 예시)',
        app_private.points(126.922,37.555),t-interval '3 days',t+make_interval(days=>case when n=3 then 2 else -2 end),
        case when n=3 then 'CONFIRMED' else 'VERIFIED' end,case when n=4 then t-interval '2 days' end,case when n=4 then t-interval '2 days'+interval '1 hour' end,5000);
      foreach uid in array array[a,b,c] loop
        insert into public.meeting_participants values(mid,uid,version,case when n=3 then 'ATTENDING' when uid=c then 'REVIEW' else 'CHECKED_IN' end);
        insert into public.deposits(meeting_id,user_id,version,amount,status)
        values(mid,uid,version,5000,case when n=4 and uid<>c then 'REFUNDED' when n=4 then 'UNDER_REVIEW' else 'HELD' end) returning id into did;
        insert into public.payment_transactions(deposit_id,idempotency_key,kind,status,provider,created_at)
          values(did,did||':seed-pay','PAY','SUCCEEDED','mock',t-interval '3 days');
        if n=4 and uid<>c then
          insert into public.meeting_checkins(meeting_id,user_id,version,checked_at) values(mid,uid,version,t-interval '2 days');
          insert into public.payment_transactions(deposit_id,idempotency_key,kind,status,provider,created_at)
            values(did,did||':refund','REFUND','SUCCEEDED','mock',t-interval '2 days');
        end if;
      end loop;
      if n=4 then
        uid := '10000000-0000-4000-8000-000000000004';
        insert into public.group_members(group_id,user_id,joined_at) values(gid,uid,t-interval '3 days');
        insert into public.meeting_participants values(mid,uid,version,'CHECKED_IN');
        insert into public.meeting_checkins(meeting_id,user_id,version,checked_at) values(mid,uid,version,t-interval '2 days');
        insert into public.deposits(meeting_id,user_id,version,amount,status) values(mid,uid,version,5000,'REFUNDED');
      end if;
    end if;
  end loop;
end $$;

-- Fixture event and private interest opt-ins are available only behind the local mock gate.
insert into app_private.activities(id,source_id,external_id,kind,status,title,summary,category,region,place,address,public_point,
  source_url,starts_at,ends_at,hours,cost_min,cost_max,duration_min,indoors,steps,safety,verified_at,published_at)
values('40000000-0000-4000-8000-000000000010','local-fixture','winter-local-event','EVENT','PUBLISHED','동네 겨울 사진 모임 (가상)',
  '가상의 사진 모임이에요. 개발 환경에서 그룹 초대와 약속 제안을 체험할 수 있어요.','photo','마포구','동네 커뮤니티 카페 (가상)',
  '서울시 마포구 (개발 예시)',app_private.points(126.922,37.555),'https://example.invalid/event',now(),now()+interval '60 days',
  '10:00~18:00 (가상)',0,0,60,true,array['공개 장소에서 만나 인사해요.','각자 찍고 싶은 풍경을 하나 이야기해요.'],
  '개발용 가상 장소예요.',now(),now());
insert into app_private.activity_saves(user_id,activity_id,public_interest)
values('10000000-0000-4000-8000-000000000002','40000000-0000-4000-8000-000000000010',true),
  ('10000000-0000-4000-8000-000000000003','40000000-0000-4000-8000-000000000010',true);
insert into app_private.meeting_activities(meeting_id,activity_id,title,place,address,public_point)
values('30000000-0000-4000-8000-000000000004','40000000-0000-4000-8000-000000000010','동네 겨울 사진 모임 (가상)',
  '동네 커뮤니티 카페 (가상)','서울시 마포구 (개발 예시)',app_private.points(126.922,37.555));
insert into app_private.group_memories(meeting_id,owner_id,note,revisit)
values('30000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000001','전시를 보고 다음에 갈 골목을 함께 골랐어요.',true);
