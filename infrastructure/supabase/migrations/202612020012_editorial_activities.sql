-- Original editorial text. Public links are references, not licensed image imports.
insert into app_private.activities(id,source_id,external_id,kind,status,title,summary,category,region,place,source_url,
  cost_min,cost_max,duration_min,indoors,steps,supplies,roles,alternative,first_meeting_tip,safety,image_key,featured,verified_at,published_at)
values
  ('40000000-0000-4000-8000-000000000001','editorial','coffee-walk','ACTIVITY_RECIPE','PUBLISHED','커피 한 잔, 골목 한 바퀴',
    '카페에서 각자 좋아하는 동네 한 곳을 소개하고, 마음이 맞는 길을 함께 걸어요.','food','마포구','연남동의 공개 카페',null,
    5000,14000,75,false,array['공개 영업 중인 카페에서 만나 음료를 주문해요.','각자 좋아하는 동네 공간을 한 곳씩 소개해요.','한 곳을 골라 큰길을 따라 걸어요.'],
    array['편한 신발','개인 음료 비용'],array['만날 카페 확인','산책 동선 확인'],'비가 오면 카페 안에서 동네의 가볼 만한 곳을 소개해요.',
    '카페 입구에서 만나고 75분 정도 함께할 계획을 미리 나눠요.','공개 영업장과 통행이 있는 보행로를 이용해요.','cafe',true,now(),now()),
  ('40000000-0000-4000-8000-000000000002','editorial','riverside-walk','ACTIVITY_RECIPE','PUBLISHED','강바람 따라 걷는 오후',
    '강을 보며 여유 있게 걷고 마음에 남은 풍경을 서로 한 장씩 나눠요.','outdoor','마포구','망원한강공원',
    'https://hangang.seoul.go.kr/www/contents/666.do?mid=468',0,8000,75,false,
    array['출발 전 공원 안내에서 통행 여부를 확인해요.','안내센터 주변에서 모여 산책로를 걸어요.','쉬어갈 곳을 골라 오늘의 풍경을 이야기해요.'],
    array['물','걷기 편한 신발'],array['날씨 확인','산책 동선 확인'],'악천후에는 가까운 공개 카페에서 사진 이야기를 나눠요.',
    '일행이 함께 도착할 수 있는 공개 출입구를 정해요.','통제구간·자전거도로와 어두운 수변을 피해요.','river',false,now(),now()),
  ('40000000-0000-4000-8000-000000000003','editorial','reading-table','ACTIVITY_RECIPE','PUBLISHED','한 페이지씩 읽는 테이블',
    '각자 가져온 책에서 마음에 남은 한 페이지를 읽고 그 이유를 들어요.','indoor','서대문구','조용히 대화할 수 있는 공개 카페',null,
    5000,18000,60,true,array['3~6명이 앉을 수 있는 공개 카페에서 모여요.','책 한 페이지를 각자 골라 소개해요.','다음에 읽어볼 문장을 서로 추천해요.'],
    array['읽고 있는 책'],array['테이블 확인','대화 순서 안내'],'카페가 만석이면 근처 공개 영업장의 빈자리를 확인해요.',
    '책을 미리 다 읽을 필요 없이 기억나는 부분만 골라 와요.','낯선 친구에게 책 구매나 연락처 공유를 요구하지 않아요.',null,false,now(),now());
insert into app_private.quest_templates values
  ('first-photo-walk','같이 걸은 풍경 하나','서로 마음에 남은 풍경을 한 가지씩 소개해요.','40000000-0000-4000-8000-000000000002'),
  ('small-reading-circle','책 이야기 한 바퀴','각자 오래 기억하고 싶은 한 문장을 친구들에게 소개해요.','40000000-0000-4000-8000-000000000003');
