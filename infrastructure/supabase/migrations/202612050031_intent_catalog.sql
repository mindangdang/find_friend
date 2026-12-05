create function app_private.intent_normalize(label text) returns text
language sql immutable strict set search_path='' as $$
  select regexp_replace(lower(normalize(label,NFKC)), '[[:space:]_-]+', '', 'g')
$$;

create table app_private.intent_categories (
  id text primary key,
  label text unique not null,
  position integer unique not null
);

create table app_private.intent_activities (
  id text primary key check(id ~ '^[a-z][a-z0-9-]{1,39}$'),
  label text not null check(length(label) between 1 and 60),
  normalized_label text generated always as (app_private.intent_normalize(label)) stored unique not null check(normalized_label <> ''),
  category text not null references app_private.intent_categories,
  tags text[] not null check(cardinality(tags) between 1 and 8),
  active boolean not null default true
);

create table app_private.intent_activity_aliases (
  label text not null check(length(label) between 1 and 60),
  normalized_label text generated always as (app_private.intent_normalize(label)) stored primary key check(normalized_label <> ''),
  activity_id text not null references app_private.intent_activities,
  listed boolean not null default true,
  active boolean not null default true
);
create index intent_aliases_by_activity on app_private.intent_activity_aliases(activity_id);

create table app_private.intent_activity_relationships (
  left_id text references app_private.intent_activities,
  right_id text references app_private.intent_activities,
  similarity numeric not null check(similarity between .50 and .99),
  check(left_id < right_id),
  primary key(left_id,right_id)
);

create table app_private.intent_presets (
  id text primary key check(id ~ '^[a-z][a-z0-9-]{1,39}$'),
  title text not null check(length(title) between 1 and 60),
  activity_ids text[] not null check(cardinality(activity_ids) between 1 and 5),
  frequency text check(frequency in ('once','occasionally','weekly','several_weekly','undecided')),
  combination text check(combination in ('all','any')),
  event_id uuid references app_private.activities,
  active boolean not null default true
);

alter table app_private.intent_categories enable row level security;
alter table app_private.intent_activities enable row level security;
alter table app_private.intent_activity_aliases enable row level security;
alter table app_private.intent_activity_relationships enable row level security;
alter table app_private.intent_presets enable row level security;
revoke all on app_private.intent_categories,app_private.intent_activities,app_private.intent_activity_aliases,
  app_private.intent_activity_relationships,app_private.intent_presets from public,anon,authenticated;

insert into app_private.intent_categories(id,label,position) values
  ('food','음식',1),('cafe','카페',2),('exercise','운동',3),('culture','문화',4),('study','공부',5),
  ('shopping','쇼핑',6),('daily','일상',7),('conversation','대화',8),('game','게임',9),('travel','여행',10),
  ('creation','창작',11),('other','기타',12);

insert into app_private.intent_activities(id,label,category,tags) values
  ('meal','식사','food','{meal,social}'),('food-tour','맛집 탐방','food','{meal,explore}'),
  ('brunch','브런치','food','{meal,morning}'),('dessert','디저트','food','{cafe,dessert}'),
  ('cooking','함께 요리하기','food','{meal,make}'),('baking','베이킹','food','{make,dessert}'),
  ('street-food','길거리 음식 탐방','food','{meal,explore}'),
  ('coffee','커피 한잔','cafe','{cafe,social}'),('cafe-study','카공','cafe','{cafe,study}'),
  ('cafe-tour','카페 투어','cafe','{cafe,explore}'),('cafe-reading','카페에서 독서','cafe','{cafe,reading}'),
  ('tea','차 마시기','cafe','{cafe,social}'),
  ('fitness','헬스','exercise','{training,indoors}'),('running','러닝','exercise','{training,outdoors}'),
  ('tennis','테니스','exercise','{racket,training}'),('badminton','배드민턴','exercise','{racket,training}'),
  ('swimming','수영','exercise','{training,water}'),('yoga','요가','exercise','{training,mindfulness}'),
  ('pilates','필라테스','exercise','{training,mindfulness}'),('cycling','자전거 타기','exercise','{training,outdoors}'),
  ('climbing','클라이밍','exercise','{training,adventure}'),('basketball','농구','exercise','{training,team}'),
  ('soccer','축구','exercise','{training,team}'),('futsal','풋살','exercise','{training,team}'),('dance','댄스','exercise','{training,performance}'),
  ('movie','영화','culture','{screen,indoors}'),('exhibition','전시','culture','{art,indoors}'),
  ('concert','공연·콘서트','culture','{music,performance}'),('theater','연극·뮤지컬','culture','{performance,indoors}'),
  ('museum','박물관','culture','{art,explore}'),('music-listening','음악 감상','culture','{music,indoors}'),
  ('festival','축제','culture','{performance,explore}'),
  ('study','공부','study','{study,indoors}'),('reading','독서','study','{study,reading}'),
  ('coding','코딩','study','{study,technology}'),('language-exchange','언어 교환','study','{study,language}'),
  ('exam-prep','시험 준비','study','{study,exam}'),('reading-club','독서 모임','study','{study,reading}'),
  ('workshop','워크숍','study','{study,make}'),
  ('clothes-shopping','옷 쇼핑','shopping','{shopping,fashion}'),('window-shopping','구경하며 쇼핑','shopping','{shopping,explore}'),
  ('market','시장 구경','shopping','{shopping,explore}'),('popup','팝업스토어','shopping','{shopping,explore}'),
  ('bookstore','서점 구경','shopping','{shopping,reading}'),('vintage','빈티지 쇼핑','shopping','{shopping,fashion}'),
  ('walk','산책','daily','{outdoors,social}'),('pet-walk','반려동물 산책','daily','{outdoors,pets}'),
  ('errands','용무 보기','daily','{errands,social}'),('grocery','장보기','daily','{errands,shopping}'),
  ('picnic','피크닉','daily','{outdoors,meal}'),('commute','같이 귀가하기','daily','{errands,social}'),
  ('meet','가볍게 만나기','conversation','{social,chat}'),('chat','일상 대화','conversation','{social,chat}'),
  ('discussion','주제 토론','conversation','{chat,study}'),('career-chat','진로 대화','conversation','{chat,career}'),
  ('networking','네트워킹','conversation','{chat,career}'),
  ('pc','PC방','game','{gaming,technology}'),('board-games','보드게임','game','{gaming,indoors}'),
  ('escape-room','방탈출','game','{gaming,adventure}'),('arcade','오락실','game','{gaming,indoors}'),
  ('console','콘솔 게임','game','{gaming,technology}'),('puzzles','퍼즐 맞추기','game','{gaming,indoors}'),
  ('day-trip','당일치기 여행','travel','{travel,explore}'),('hiking','등산','travel','{outdoors,training}'),
  ('camping','캠핑','travel','{travel,outdoors}'),('city-tour','동네 탐방','travel','{travel,explore}'),
  ('beach','바다 구경','travel','{travel,water}'),
  ('photography','사진 촬영','creation','{art,photo}'),('drawing','그리기','creation','{art,make}'),
  ('craft','공예','creation','{art,make}'),('writing','글쓰기','creation','{reading,make}'),
  ('pottery','도예','creation','{art,make}'),('music-making','악기 연주','creation','{music,make}'),
  ('knitting','뜨개질','creation','{art,make}'),('video-making','영상 제작','creation','{photo,make}'),
  ('volunteering','봉사','other','{community,social}'),('gardening','정원 가꾸기','other','{outdoors,make}'),
  ('stargazing','별 보기','other','{outdoors,explore}'),('meditation','명상','other','{mindfulness,wellbeing}');

insert into app_private.intent_activity_aliases(activity_id,label) values
  ('meal','밥친구'),('meal','식사 동행'),('meal','같이 저녁 먹기'),('meal','밥 먹기'),('meal','저녁 식사'),
  ('food-tour','맛집'),('food-tour','맛집 투어'),('brunch','브런치 모임'),('dessert','후식'),('cooking','요리'),
  ('baking','빵 만들기'),('street-food','길거리 음식'),('coffee','카페'),('coffee','커피 마시기'),
  ('cafe-study','카페 공부'),('cafe-study','카페에서 과제하기'),('cafe-study','카페에서 공부'),('cafe-study','카공친구'),
  ('cafe-tour','카페 탐방'),('cafe-reading','카페 독서'),('tea','티타임'),
  ('fitness','웨이트 트레이닝'),('fitness','근력 운동'),('fitness','짐'),('running','달리기'),('running','조깅'),('running','런닝'),
  ('tennis','테니스 치기'),('badminton','배드민턴 치기'),('swimming','수영하기'),('yoga','요가 수련'),('pilates','필라테스 수업'),
  ('cycling','라이딩'),('climbing','암벽 등반'),('basketball','농구하기'),('soccer','축구하기'),('dance','춤'),
  ('movie','영화 관람'),('exhibition','전시회'),('concert','콘서트'),('theater','뮤지컬'),('museum','박물관 관람'),
  ('music-listening','음악'),('festival','페스티벌'),('study','같이 공부'),('reading','책 읽기'),('coding','프로그래밍'),
  ('language-exchange','외국어 회화'),('language-exchange','일본어 회화 연습'),('exam-prep','자격증 공부'),
  ('reading-club','북클럽'),('workshop','원데이 클래스'),('clothes-shopping','옷 사기'),('window-shopping','아이쇼핑'),
  ('market','마켓 구경'),('popup','팝업'),('bookstore','책방'),('vintage','구제 쇼핑'),('walk','걷기'),
  ('pet-walk','강아지 산책'),('errands','볼일 보기'),('grocery','마트 가기'),('picnic','소풍'),('commute','함께 귀가'),
  ('meet','만남'),('chat','수다'),('discussion','의견 나누기'),('career-chat','커리어 대화'),('networking','교류 모임'),
  ('pc','피시방'),('board-games','보드 게임 모임'),('escape-room','방탈출 카페'),('arcade','오락실 게임'),('console','비디오 게임'),
  ('puzzles','직소 퍼즐'),('day-trip','근교 여행'),('hiking','트레킹'),('camping','야영'),('city-tour','동네 구경'),
  ('beach','해변 산책'),('photography','출사'),('photography','사진 찍기'),('photography','사진 산책'),('photography','사진'),
  ('drawing','드로잉'),('craft','수공예'),('writing','창작 글쓰기'),('pottery','도자기 만들기'),('music-making','합주'),
  ('knitting','뜨개'),('video-making','영상 촬영'),('volunteering','자원봉사'),('gardening','가드닝'),
  ('stargazing','별 관측'),('meditation','마음 챙김');

insert into app_private.intent_activity_relationships(left_id,right_id,similarity)
select least(a,b),greatest(a,b),similarity from (values
  ('cafe-study','cafe-tour',.65),('cafe-study','study',.85),('cafe-study','cafe-reading',.75),
  ('coffee','cafe-tour',.80),('fitness','pilates',.65),('fitness','running',.60),('pilates','yoga',.85),
  ('soccer','futsal',.85),('walk','running',.65),('walk','pet-walk',.80),('walk','hiking',.60),('photography','walk',.55),
  ('meal','food-tour',.85),('meal','brunch',.80),('exhibition','museum',.80),('reading','reading-club',.80),
  ('reading','cafe-reading',.85),('pc','console',.70),('market','popup',.60),('tennis','badminton',.75)
) related(a,b,similarity);

insert into app_private.intent_presets(id,title,activity_ids,frequency,combination) values
  ('meal-friend','밥친구','{meal}',null,null),('cafe-study-friend','카공친구','{cafe-study}',null,null),
  ('fitness-friend','운동메이트','{fitness}',null,null),('regular-running','정기 러닝메이트','{running}','weekly',null),
  ('photos-and-walk','사진 찍고 산책하기','{photography,walk}',null,'all'),
  ('shop-and-eat','쇼핑하고 저녁 먹기','{clothes-shopping,meal}',null,'all'),
  ('culture-friend','영화나 전시 같이 보기','{movie,exhibition}',null,'any'),
  ('board-game-friend','보드게임 친구','{board-games}',null,null);

create function app_private.intent_activity_id(label text) returns text
language sql stable strict set search_path='' as $$
  select a.id from app_private.intent_activities a
    where a.active and (a.id=lower(trim($1)) or a.normalized_label=app_private.intent_normalize($1))
  union all
  select a.id from app_private.intent_activity_aliases x join app_private.intent_activities a on a.id=x.activity_id
    where a.active and x.active and x.normalized_label=app_private.intent_normalize($1)
  limit 1
$$;

create function app_private.intent_activity_similarity(left_id text,right_id text) returns numeric
language sql stable strict set search_path='' as $$
  select coalesce((select case
    when a.id=b.id then 1
    when r.similarity is not null then r.similarity
    when a.category=b.category or a.tags && b.tags then .25
    else 0 end
    from app_private.intent_activities a cross join app_private.intent_activities b
    left join app_private.intent_activity_relationships r
      on r.left_id=least(a.id,b.id) and r.right_id=greatest(a.id,b.id)
    where a.id=$1 and b.id=$2 and a.active and b.active),0)
$$;

create function app_private.intent_activity_card(a app_private.intent_activities,manage boolean) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('id',a.id,'label',a.label,'category',a.category,'tags',a.tags,'aliases',
    array(select x.label from app_private.intent_activity_aliases x where x.activity_id=a.id and x.active and x.listed order by x.label))
    || case when manage then jsonb_build_object('active',a.active,'aliasEntries',coalesce((
      select jsonb_agg(jsonb_build_object('label',x.label,'active',x.active,'listed',x.listed) order by x.label)
      from app_private.intent_activity_aliases x where x.activity_id=a.id),'[]'::jsonb)) else '{}'::jsonb end
$$;

create function app_private.intent_catalog_snapshot(uid uuid,manage boolean) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('categories', (select jsonb_agg(jsonb_build_object('id',c.id,'label',c.label) order by c.position)
    from app_private.intent_categories c),
    'activities',coalesce((select jsonb_agg(app_private.intent_activity_card(a,manage) order by c.position,a.label,a.id)
      from app_private.intent_activities a join app_private.intent_categories c on c.id=a.category where a.active or manage),'[]'::jsonb),
    'presets',coalesce((select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id',p.id,'title',p.title,'activityIds',p.activity_ids,
      'frequency',p.frequency,'combination',p.combination,'eventId',p.event_id,'active',case when manage then p.active end))
      order by p.id)
      from app_private.intent_presets p where manage or (p.active
        and not exists(select 1 from unnest(p.activity_ids) ids(id) where not exists(
          select 1 from app_private.intent_activities a where a.id=ids.id and a.active))
        and (p.event_id is null or (app_private.experience_enabled('activities') and exists(
          select 1 from app_private.activities e where e.id=p.event_id and app_private.activity_visible(e)))))),'[]'::jsonb))
    || case when manage then '{}'::jsonb else jsonb_build_object(
      'personalizedActivityIds',array(select distinct ids.id from public.user_interests ui join public.interests i on i.id=ui.interest_id
        cross join lateral (select app_private.intent_activity_id(i.label) id) ids where ui.user_id=uid and ids.id is not null order by ids.id),
      'wishlistActivityIds',array(select distinct a.id from app_private.activity_saves s join app_private.activities e on e.id=s.activity_id
        join app_private.intent_activities a on a.id=app_private.intent_activity_id(e.title) or a.id=case e.category
          when 'outdoor' then 'walk' when 'culture' then 'exhibition' when 'food' then 'food-tour' when 'photo' then 'photography'
          when 'market' then 'market' when 'indoor' then 'board-games' end
        where s.user_id=uid and a.active and app_private.activity_visible(e) and app_private.experience_enabled('activities') order by a.id)) end
$$;

create function public.intent_catalog(action text,body jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  uid uuid:=auth.uid();
  target_id text:=body->>'id';
  input_label text:=trim(body->>'label');
  normalized text:=app_private.intent_normalize(input_label);
  previous_alias text:=app_private.intent_normalize(body->>'previousLabel');
  enabled boolean;
  values_list text[];
  linked_event uuid;
begin
  if not app_private.active(uid) then
    raise exception using errcode='42501',message='가입 및 인증을 완료해 주세요.';
  end if;
  if action='list' then
    perform app_private.limit_action(uid,'intent_catalog_read',60);
    return app_private.intent_catalog_snapshot(uid,false);
  end if;
  if not app_private.can_operate_content(uid) then
    raise exception using errcode='42501',message='콘텐츠 운영 권한이 필요해요.';
  end if;
  if action='manage' then
    perform app_private.limit_action(uid,'intent_catalog_manage',45);
    return app_private.intent_catalog_snapshot(uid,true);
  end if;
  if jsonb_typeof(body) is distinct from 'object' or length(body::text)>4000
    or target_id is null or target_id !~ '^[a-z][a-z0-9-]{1,39}$' or jsonb_typeof(body->'active') is distinct from 'boolean'
    or (body?'createOnly' and jsonb_typeof(body->'createOnly') is distinct from 'boolean') then
    raise exception '카탈로그 항목을 확인해 주세요.';
  end if;
  perform app_private.limit_action(uid,'intent_catalog_write',40);
  perform pg_advisory_xact_lock(21437,31);
  enabled:=(body->>'active')::boolean;

  if action in ('save_activity','save_alias') then
    if jsonb_typeof(body->'label') is distinct from 'string' or length(input_label) not between 1 and 60
      or normalized='' or input_label ~ '[[:cntrl:]]' then raise exception '활동 이름을 확인해 주세요.'; end if;
    if exists(select 1 from app_private.intent_activities a
      where (a.normalized_label=normalized or app_private.intent_normalize(a.id)=normalized)
        and (action='save_alias' or a.id<>target_id)) then
      raise exception '이미 카탈로그에 같은 활동 이름이 있어요.';
    end if;
  end if;

  case action
    when 'save_activity' then
      if body->'createOnly'='true'::jsonb and exists(select 1 from app_private.intent_activities a where a.id=target_id) then
        raise exception '이미 사용 중인 활동 ID예요.';
      end if;
      if not exists(select 1 from app_private.intent_categories c where c.id=body->>'category')
        or jsonb_typeof(body->'tags') is distinct from 'array' then raise exception '분류와 태그를 확인해 주세요.'; end if;
      select array_agg(distinct lower(trim(value))) into values_list from jsonb_array_elements_text(body->'tags');
      if cardinality(values_list) is null or cardinality(values_list) not between 1 and 8
        or exists(select 1 from unnest(values_list) x(value) where value is null or length(value) not between 1 and 30 or value ~ '[[:cntrl:]]')
        or exists(select 1 from jsonb_array_elements(body->'tags') x where jsonb_typeof(x) is distinct from 'string') then
        raise exception '태그를 1~8개 입력해 주세요.';
      end if;
      if exists(select 1 from app_private.intent_activity_aliases x
        where x.normalized_label in (normalized,app_private.intent_normalize(target_id)))
        or exists(select 1 from app_private.intent_activities a where a.id<>target_id
          and (a.normalized_label=app_private.intent_normalize(target_id)
            or app_private.intent_normalize(a.id)=app_private.intent_normalize(target_id))) then
        raise exception '이미 카탈로그에 같은 활동 이름이나 동의어가 있어요.';
      end if;
      insert into app_private.intent_activities as a(id,label,category,tags,active)
        values(target_id,input_label,body->>'category',values_list,enabled)
        on conflict(id) do update set label=excluded.label,category=excluded.category,tags=excluded.tags,active=excluded.active;
    when 'save_alias' then
      if jsonb_typeof(body->'listed') is distinct from 'boolean'
        or not exists(select 1 from app_private.intent_activities a where a.id=target_id) then
        raise exception '연결할 활동을 골라 주세요.';
      end if;
      if exists(select 1 from app_private.intent_activity_aliases x
        where x.normalized_label=normalized and x.normalized_label is distinct from previous_alias) then
        raise exception '이미 등록된 동의어예요. 목록에서 편집해 주세요.';
      end if;
      if previous_alias is null then
        insert into app_private.intent_activity_aliases(label,activity_id,listed,active)
          values(input_label,target_id,(body->>'listed')::boolean,enabled);
      else
        update app_private.intent_activity_aliases x set label=input_label,activity_id=target_id,
          listed=(body->>'listed')::boolean,active=enabled where x.normalized_label=previous_alias;
        if not found then raise exception '동의어를 찾을 수 없어요. 목록을 새로 불러와 주세요.'; end if;
      end if;
    when 'save_preset' then
      if body->'createOnly'='true'::jsonb and exists(select 1 from app_private.intent_presets p where p.id=target_id) then
        raise exception '이미 사용 중인 프리셋 ID예요.';
      end if;
      if jsonb_typeof(body->'title') is distinct from 'string' or length(trim(body->>'title')) not between 1 and 60
        or body->>'title' ~ '[[:cntrl:]]' or jsonb_typeof(body->'activityIds') is distinct from 'array' then
        raise exception '프리셋 제목과 활동을 확인해 주세요.';
      end if;
      select array_agg(value) into values_list from jsonb_array_elements_text(body->'activityIds');
      if cardinality(values_list) is null or cardinality(values_list) not between 1 and 5
        or cardinality(values_list)<>(select count(distinct value) from unnest(values_list) x(value))
        or exists(select 1 from unnest(values_list) x(id) where not exists(
          select 1 from app_private.intent_activities a where a.id=x.id and (a.active or not enabled))) then
        raise exception '프리셋에 서로 다른 활동을 1~5개 골라 주세요.';
      end if;
      if (body->>'frequency' is not null and body->>'frequency' not in ('once','occasionally','weekly','several_weekly','undecided'))
        or (body->>'combination' is not null and body->>'combination' not in ('all','any')) then
        raise exception '반복 빈도와 활동 조합을 확인해 주세요.';
      end if;
      if body->>'eventId' is not null then
        if body->>'eventId' !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then raise exception '행사 ID를 확인해 주세요.'; end if;
        linked_event:=(body->>'eventId')::uuid;
        if not exists(select 1 from app_private.activities e where e.id=linked_event and e.kind='EVENT'
          and (not enabled or app_private.activity_visible(e))) then
          raise exception '게시 중인 행사를 연결해 주세요.';
        end if;
      end if;
      insert into app_private.intent_presets(id,title,activity_ids,frequency,combination,event_id,active)
        values(target_id,trim(body->>'title'),values_list,body->>'frequency',body->>'combination',linked_event,enabled)
        on conflict(id) do update set title=excluded.title,activity_ids=excluded.activity_ids,frequency=excluded.frequency,
          combination=excluded.combination,event_id=excluded.event_id,active=excluded.active;
    else raise exception '지원하지 않는 카탈로그 작업이에요.';
  end case;
  insert into app_private.content_audit(actor,action,new_status)
    values(uid,'intent_catalog:'||action||':'||target_id,case when enabled then 'ACTIVE' else 'INACTIVE' end);
  return jsonb_build_object('ok',true);
end $$;

revoke execute on function app_private.intent_normalize(text),app_private.intent_activity_id(text),
  app_private.intent_activity_similarity(text,text),app_private.intent_activity_card(app_private.intent_activities,boolean),
  app_private.intent_catalog_snapshot(uuid,boolean) from public,anon,authenticated;
revoke execute on function public.intent_catalog(text,jsonb) from public,anon;
grant execute on function public.intent_catalog(text,jsonb) to authenticated;
