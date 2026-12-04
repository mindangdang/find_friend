-- Additional accounts for recommendation boundaries and concurrent group requests.
begin;
do $$
declare t timestamptz:=statement_timestamp(); n int; uid uuid;
  names text[]:=array['지우','김서윤','이준호','박하린','최도윤','윤채원','한서진','정현우','이나은','신유진','오시우','민예준','배수아','임지호','백은서','권이안'];
  regions text[]:=array['마포구','마포구','서대문구','용산구','영등포구','은평구'];
  slot_age int; photo text;
begin
  foreach n in array array[5,6,7,8,9,10,11,12,15,16] loop
    uid := ('10000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid;
    insert into auth.users(instance_id,id,aud,role,email,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at,confirmation_token,recovery_token,email_change,email_change_token_new,email_change_token_current,phone_change,phone_change_token,reauthentication_token)
      values('00000000-0000-0000-0000-000000000000',uid,'authenticated','authenticated','neighbor'||lpad(n::text,2,'0')||'@example.invalid',t,
        '{"provider":"email","providers":["email"]}','{}',t,t,'','','','','','','','');
    insert into auth.identities(id,user_id,provider_id,identity_data,provider,last_sign_in_at,created_at,updated_at)
      values(gen_random_uuid(),uid,uid::text,jsonb_build_object('sub',uid::text,'email','neighbor'||lpad(n::text,2,'0')||'@example.invalid'),'email',t,t,t);
    slot_age := case n when 5 then 30 when 6 then 31 else 26+n%4 end;
    photo := 'fixture:'||(n);
    insert into public.private_user_data(user_id,birth_date,terms_at,identity_at,face_at,status,created_at,social_mode,accepting_invites)
    values(uid,((t at time zone 'Asia/Seoul')::date-make_interval(years=>slot_age))::date,t,
      case when n<>9 then t end,case when n<>9 and n<>10 then t end,case when n in (9,10) then 'PENDING' else 'ACTIVE' end,t,
      case when n not in (9,10) then 'I' end,true);
    if n<>9 then insert into public.identity_verifications(user_id,provider,reference,verified_at) values(uid,'mock','seed-identity-'||n,t); end if;
    if n not in (9,10) then insert into public.face_verifications(user_id,provider,reference,verified_at,photo_path) values(uid,'mock','seed-face-'||n,t,photo); end if;
    insert into public.profiles(user_id,nickname,gender,photo_path,bio,region,last_active)
      values(uid,names[n],case when n in (6,8,9,10,15) then '여성' else '남성' end,
        photo,'추천과 초대 경계 확인용 계정입니다.',regions[1+((n-1)%6)],t-make_interval(hours=>n));
    insert into public.user_locations(user_id,point,region) values(uid,app_private.points(126.907+0.009*(n-1),37.552+0.003*(n%4)),regions[1+((n-1)%6)]);
    insert into public.user_interests values(uid,'coffee'),(uid,'walk'),(uid,case when n%2=0 then 'show' else 'book' end);
    perform app_private.mock_transit_routing(uid);
  end loop;
  update public.transit_time_cache set minutes=90 where (from_id,to_id) in (
    ('10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000007'),
    ('10000000-0000-4000-8000-000000000007','10000000-0000-4000-8000-000000000001'));
  update public.transit_time_cache set minutes=91 where from_id='10000000-0000-4000-8000-000000000008' and to_id='10000000-0000-4000-8000-000000000001';
  insert into public.user_blocks values('10000000-0000-4000-8000-000000000011','10000000-0000-4000-8000-000000000001',t);
end $$;

insert into app_private.activity_saves(user_id,activity_id,public_interest)
values('10000000-0000-4000-8000-000000000002','40000000-0000-4000-8000-000000000010',true),
  ('10000000-0000-4000-8000-000000000003','40000000-0000-4000-8000-000000000010',true)
on conflict (user_id, activity_id) do update set public_interest = excluded.public_interest;
commit;
