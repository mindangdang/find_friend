create function app_private.verified_session_presence(sid uuid, who uuid) returns boolean
language sql stable set search_path='' as $$
  select app_private.active(who) and exists(
    select 1 from app_private.experience_attendance a join app_private.experience_sessions s on s.id=a.session
    join app_private.experience_cohorts c on c.id=s.cohort
    join app_private.experience_programs p on p.id=c.program
    where a.session=sid and a.uid=who and a.source='HOST' and s.starts_at<=app_private.clock()
      and c.status not in ('DRAFT','CANCELLED') and (not p.fixture or app_private.mock())
      and app_private.v82_partner_public(p.partner))
$$;

create or replace function app_private.recall_allowed(sid uuid, who uuid, other uuid) returns boolean
language sql stable set search_path='' as $$
  select app_private.experience_pair(who,other)
    and app_private.verified_session_presence(sid,who)
    and app_private.verified_session_presence(sid,other)
    and exists(select 1 from app_private.recall_consent x where (x.session,x.uid)=(sid,other))
$$;

create or replace function app_private.recall_mutual(sid uuid, a uuid, b uuid) returns boolean
language sql stable set search_path='' as $$
  select app_private.finished_attendance(sid,a) and app_private.finished_attendance(sid,b)
    and app_private.recall_allowed(sid,a,b) and app_private.recall_allowed(sid,b,a)
    and exists(select 1 from app_private.recall_interests i where (i.session,i.owner,i.peer)=(sid,a,b))
    and exists(select 1 from app_private.recall_interests i where (i.session,i.owner,i.peer)=(sid,b,a))
$$;

-- A safety report may name an actual co-attendee regardless of consent or blocks.
create function app_private.session_report_peer(sid uuid, who uuid, other uuid) returns boolean
language sql stable set search_path='' as $$
  select who<>other and app_private.verified_session_presence(sid,who)
    and exists(select 1 from app_private.experience_attendance
      where session=sid and uid=other and source='HOST')
$$;

create or replace function app_private.recall_candidates(sid uuid, who uuid, filters jsonb) returns jsonb
language sql stable set search_path='' as $$
  with options as (
    select coalesce((select array_agg(lower(x)) from jsonb_array_elements_text(coalesce(filters->'terms','[]')) x),'{}') terms,
      lower(nullif(btrim(filters->>'nickname'),'')) nickname,(filters->>'minAge')::int min_age,(filters->>'maxAge')::int max_age,
      coalesce((filters->>'samePod')::boolean,false) same_pod
  ), visible as materialized (
    select p.user_id id,p.nickname,p.bio,case when age_pref.show_age then app_private.age(p.user_id) end age,
      coalesce(tags.labels,'{}') interests,
      case when p.photo_path is not null and
        (public.can_read_profile(p.user_id) or public.can_read_experience_photo(p.photo_path))
        then p.photo_path end photo,
      exists(
        with assignments as (
          select uid,current room,recorded_at entered,
            lead(recorded_at) over (partition by uid order by recorded_at,id) departed
          from app_private.pod_assignment_events
          where cohort=s.cohort and uid in (who,p.user_id)
        )
        select 1 from assignments a join assignments b on a.room=b.room
        where a.uid=who and b.uid=p.user_id and greatest(a.entered,b.entered)<
          least(coalesce(a.departed,s.ends_at),coalesce(b.departed,s.ends_at),s.ends_at,app_private.clock())
      ) same_pod
    from app_private.recall_consent permission join public.profiles p on p.user_id=permission.uid
    join app_private.experience_sessions s on s.id=permission.session
    left join app_private.v82_preferences age_pref on age_pref.uid=p.user_id
    left join lateral (select array_agg(i.label order by i.label) labels from public.user_interests u
      join public.interests i on i.id=u.interest_id where u.user_id=p.user_id) tags on true
    where permission.session=sid and app_private.recall_allowed(sid,who,p.user_id)
  ), ranked as (
    select v.*,
      array_remove(array[case when o.nickname is not null then '공개 닉네임' end,
        case when o.min_age is not null or o.max_age is not null then '공개 나이' end,
        case when v.same_pod then '같은 소그룹' end,
        case when cardinality(o.terms)>0 then '공개 프로필 검색어' end],null) matches,
      case when o.nickname=lower(v.nickname) then 2 else 0 end + 0.25*v.same_pod::int score
    from visible v cross join options o
    cross join lateral (select count(*) matches from unnest(o.terms) word
      where strpos(lower(v.bio||' '||array_to_string(v.interests,' ')||' '||v.nickname),word)>0) hits
    where (o.nickname is null or strpos(lower(v.nickname),o.nickname)>0)
      and (o.min_age is null or v.age>=o.min_age) and (o.max_age is null or v.age<=o.max_age)
      and (not o.same_pod or v.same_pod) and (cardinality(o.terms)=0 or hits.matches=cardinality(o.terms))
    order by score desc,v.nickname,v.id limit 8
  )
  select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'nickname',r.nickname,'age',r.age,
    'bio',r.bio,'photo',r.photo,'matches',r.matches,'interests',r.interests,'samePod',r.same_pod,
    'selected',exists(select 1 from app_private.recall_interests q where (q.session,q.owner,q.peer)=(sid,who,r.id)),
    'mutual',app_private.recall_mutual(sid,who,r.id))
    order by r.score desc,r.nickname,r.id),'[]') from ranked r
$$;

create or replace function public.experience_connections(action text, body jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  who uuid:=auth.uid(); sid uuid; other uuid; cohort_id uuid; q app_private.experience_quality;
  filters jsonb; finished boolean; program app_private.experience_programs;
begin
  if not app_private.active(who) then raise exception '가입 및 인증을 완료해 주세요.'; end if;
  if jsonb_typeof(body) is distinct from 'object' or length(body::text)>3000 then
    raise exception '요청 내용을 확인해 주세요.'; end if;
  perform app_private.lock_state();
  perform app_private.limit_action(who,'experience_connections',35);
  sid:=(body->>'session')::uuid;
  other:=(body->>'peer')::uuid;
  if action='operator_quality' then
    select p.* into program from app_private.experience_cohorts c join app_private.experience_programs p on p.id=c.program
      where c.id=(body->>'cohort')::uuid and (not p.fixture or app_private.mock())
        and app_private.v82_partner_role(who,p.partner) in ('OPERATOR','ADMIN','INSTRUCTOR','PLATFORM');
    if not found then raise exception '프로그램 운영 권한을 확인해 주세요.'; end if;
    return (with attendance as (
      select a.uid,count(*) n from app_private.experience_attendance a
      join app_private.experience_sessions s on s.id=a.session and s.ends_at<=app_private.clock()
      join app_private.experience_cohorts c on c.id=s.cohort and c.program=program.id and c.status<>'CANCELLED'
      where a.source='HOST' group by a.uid
    ) select (app_private.community_quality_for(program.id)-'reviews')||jsonb_build_object('repeatRate',
      case when count(*)>=5 then round(count(*) filter(where n>=2)*100.0/count(*)) end) from attendance);
  end if;
  if not app_private.verified_session_presence(sid,who) then raise exception '운영자가 확인한 참석 기록이 필요해요.'; end if;
  finished:=app_private.finished_attendance(sid,who);
  if not finished and action not in ('status','consent','recall','report_session','report_targets') then
    raise exception '회차가 끝난 뒤에 이용할 수 있어요.';
  end if;

  if action='report_targets' then
    return (select coalesce(jsonb_agg(jsonb_build_object('id',a.uid,'nickname',p.nickname)
        order by p.nickname,a.uid),'[]') from app_private.experience_attendance a
      join public.profiles p on p.user_id=a.uid
      where a.session=sid and a.source='HOST' and a.uid<>who);
  end if;
  if action='report_session' then
    select s.cohort into cohort_id from app_private.experience_sessions s where s.id=sid;
    if other is null then
      select coalesce(s.applicant,p.created_by) into other
        from app_private.experience_cohorts c join app_private.experience_programs p on p.id=c.program
        left join app_private.v82_partners s on s.id=p.partner where c.id=cohort_id;
    elsif not app_private.session_report_peer(sid,who,other) then
      raise exception '신고 대상을 확인해 주세요.';
    end if;
    if other is null or other=who then raise exception '신고 대상을 확인해 주세요.'; end if;
    perform app_private.report_experience(who,other,cohort_id,sid,'session','',body);
    return 'true';
  end if;
  if action='status' then
    select * into q from app_private.experience_quality where (session,uid)=(sid,who);
    return jsonb_build_object(
      'ended',finished,
      'searchable',exists(select 1 from app_private.recall_consent where (session,uid)=(sid,who)),
      'review',case when q.uid is not null then to_jsonb(q)-'session'-'uid'-'updated_at' end);
  elsif action='consent' then
    if body->'enabled'='true' then
      insert into app_private.recall_consent values(sid,who) on conflict do nothing;
    elsif body->'enabled'='false' then
      delete from app_private.recall_consent where (session,uid)=(sid,who);
    else raise exception '검색 공개 설정을 확인해 주세요.'; end if;
  elsif action='mutual_peer' then
    return (select jsonb_build_object('id',p.user_id,'nickname',p.nickname)
      from public.profiles p where p.user_id=other and app_private.recall_mutual(sid,who,other));
  elsif action='recall' then
    filters:=coalesce(body->'filters','{}');
    if jsonb_typeof(filters)<>'object' or filters-'terms'-'nickname'-'minAge'-'maxAge'-'samePod'<>'{}'
      or length(filters::text)>600 or (filters ? 'terms' and jsonb_typeof(filters->'terms')<>'array')
      or jsonb_array_length(coalesce(filters->'terms','[]'))>6
      or length(coalesce(filters->>'nickname',''))>24
      or exists(select 1 from jsonb_array_elements(coalesce(filters->'terms','[]')) x
        where jsonb_typeof(x)<>'string' or length(btrim(x#>>'{}')) not between 1 and 24)
      or (filters->>'minAge')::int not between 19 and 120 or (filters->>'maxAge')::int not between 19 and 120
      or (filters->>'minAge')::int>(filters->>'maxAge')::int then raise exception '공개 검색 조건을 확인해 주세요.'; end if;
    return app_private.recall_candidates(sid,who,filters);
  elsif action='interest' then
    if body->'enabled'='false' then
      delete from app_private.recall_interests x where (x.session,x.owner,x.peer)=(sid,who,other);
    elsif body->'enabled'='true' then
      if not app_private.recall_allowed(sid,who,other) or not app_private.recall_allowed(sid,other,who) then
        raise exception '서로 공동 참석자 검색을 허용했는지 확인해 주세요.';
      end if;
      if (select count(*) from app_private.recall_interests x where (x.session,x.owner)=(sid,who))>=3
        and not exists(select 1 from app_private.recall_interests x where (x.session,x.owner,x.peer)=(sid,who,other)) then
        raise exception '회차별로 최대 3명에게 관심을 표현할 수 있어요.';
      end if;
      insert into app_private.recall_interests values(sid,who,other) on conflict do nothing;
    else raise exception '관심 설정을 확인해 주세요.'; end if;
  elsif action='review' then
    if jsonb_typeof(body->'publish') is distinct from 'boolean' then raise exception '후기 공개 설정을 확인해 주세요.'; end if;
    insert into app_private.experience_quality values(sid,who,
      (body->>'fun')::smallint,(body->>'welcome')::smallint,(body->>'exchange')::smallint,
      (body->>'host')::smallint,(body->>'repeat')::smallint,btrim(coalesce(body->>'review','')),
      (body->>'publish')::boolean,app_private.clock())
      on conflict(session,uid) do update set fun=excluded.fun,welcome=excluded.welcome,exchange=excluded.exchange,
        host=excluded.host,repeat=excluded.repeat,review=excluded.review,publish=excluded.publish,updated_at=excluded.updated_at;
  elsif action='delete_review' then
    delete from app_private.experience_quality where (session,uid)=(sid,who);
  else raise exception '활동 마무리 요청을 확인해 주세요.'; end if;
  return 'true';
end $$;

create or replace function app_private.v7_friend_list(uid uuid) returns jsonb
language sql stable set search_path='' as $$
  with peers as (
    select y.user_id id,max(p.verified_at) met_at from app_private.v7_participants x
    join app_private.v7_participants y using(proposal_id) join app_private.v7_proposals p on p.id=x.proposal_id
    where x.user_id=uid and x.checked_at is not null and y.checked_at is not null and x.user_id<>y.user_id
      and app_private.v7_verified_attendee(p.id,uid) and app_private.v7_verified_attendee(p.id,y.user_id)
    group by y.user_id
    union all
    select y.user_id,max(m.verified_at) from public.meeting_checkins x
    join public.meeting_checkins y using(meeting_id,version) join public.meetings m on (m.id,m.version)=(x.meeting_id,x.version)
    where x.user_id=uid and x.status='CHECKED_IN' and y.status='CHECKED_IN' and y.user_id<>uid
      and app_private.met_in_group(uid,y.user_id,m.group_id)
    group by y.user_id
    union all
    select y.uid,max(s.ends_at) from app_private.experience_attendance x
    join app_private.experience_attendance y using(session) join app_private.experience_sessions s on s.id=x.session
    where x.uid=v7_friend_list.uid and x.source='HOST' and y.source='HOST'
      and app_private.experience_shared(s.id,v7_friend_list.uid,y.uid) and (app_private.experience_mutual(s.id,'AFTER',v7_friend_list.uid,y.uid)
        or app_private.recall_mutual(s.id,v7_friend_list.uid,y.uid))
    group by y.uid
  ), ranked as (
    select p.id,max(p.met_at) met_at from peers p where app_private.active(p.id) and not app_private.discovery_blocked(uid,p.id)
    group by p.id order by max(p.met_at) desc,p.id limit 60
  )
  select coalesce(jsonb_agg(jsonb_build_object('id',p.user_id,'nickname',p.nickname,'lastMetAt',r.met_at,
    'myInterest',mine.owner is not null,
    'mutual',(mine.owner is not null and theirs.owner is not null) or app_private.recall_relation(uid,r.id),
    'photo',case when public.can_read_profile(p.user_id) or public.can_read_experience_photo(p.photo_path) then p.photo_path end,
    'activities',coalesce((select jsonb_agg(title order by title) from (
      select distinct ep.title from app_private.experience_attendance x
      join app_private.experience_attendance y using(session)
      join app_private.experience_sessions s on s.id=x.session
      join app_private.experience_cohorts c on c.id=s.cohort
      join app_private.experience_programs ep on ep.id=c.program
      where x.uid=v7_friend_list.uid and y.uid=r.id and x.source='HOST' and y.source='HOST'
        and app_private.experience_shared(s.id,v7_friend_list.uid,r.id)
        and (app_private.recall_mutual(s.id,v7_friend_list.uid,r.id)
          or app_private.experience_mutual(s.id,'AFTER',v7_friend_list.uid,r.id))
      order by ep.title limit 4) attended_programs),'[]'),
    'canDiscover',app_private.v7_profile(uid,p.user_id) is not null,
    'groups',coalesce((select jsonb_agg(jsonb_build_object('id',g.id,'name',g.name) order by g.name,g.id)
      from public.group_members m join public.groups g on g.id=m.group_id
      where m.user_id=uid and m.left_at is null and app_private.met_in_group(uid,p.user_id,g.id)),'[]'))
    order by r.met_at desc,p.user_id),'[]')
  from ranked r join public.profiles p on p.user_id=r.id
  left join app_private.v7_repeat_interest mine on (mine.owner,mine.peer)=(uid,r.id)
  left join app_private.v7_repeat_interest theirs on (theirs.owner,theirs.peer)=(r.id,uid)
$$;


create or replace function app_private.experience_detail(c app_private.experience_cohorts, viewer uuid, operator boolean) returns jsonb
language sql stable set search_path='' as $$
  select app_private.experience_card(c)||jsonb_build_object(
    'description',p.description,'venue',p.venue,'instructor',p.instructor,'host',p.host,
    'partnerIntroduction',(select introduction from app_private.v82_partners where id=p.partner and status='APPROVED'),
    'difficulty',p.difficulty,'requirements',p.requirements,'policy',p.policy,'safety',p.safety,
    'minimum',c.minimum,'capacity',c.capacity,'version',c.version,'programVersion',p.version,'programId',p.id,
    'source',c.source,'cost',case when operator then c.cost end,'experiment',case when operator then c.experiment end,
    'announcement',case when operator or m.state in ('CONFIRMED','WAITING_TERMS','PAYMENT_PENDING') then c.announcement else '' end,'paymentNotice',case when operator or m.state='PAYMENT_PENDING'
      and m.hold_until>app_private.clock() and m.agreed=c.version then c.payment_notice end,
    'membership',case when m.uid is not null then jsonb_build_object('state',app_private.experience_state(m),
      'payment',app_private.experience_payment(c.id,viewer),'preview',m.preview,'agreed',m.agreed=c.version,
      'holdUntil',m.hold_until,'dependency',case when m.requires is not null then exists(
        select 1 from app_private.experience_members r where r.cohort=c.id and r.uid=m.requires
          and r.state='CONFIRMED' and r.agreed=c.version and app_private.experience_pair(viewer,r.uid)) end) end,
    'sessions',coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'startsAt',s.starts_at,'endsAt',s.ends_at,'agenda',s.agenda,
      'attendance',a.source,'ended',s.ends_at<=app_private.clock(),
      'started',s.starts_at<=app_private.clock(),
      'checkInOpen',app_private.clock() between s.starts_at-interval '15 minutes' and s.ends_at+interval '1 hour') order by s.starts_at)
      from app_private.experience_sessions s left join app_private.experience_attendance a on a.session=s.id and a.uid=viewer
      where s.cohort=c.id),'[]'),
    'people',coalesce((select jsonb_agg(jsonb_build_object('id',q.user_id,'nickname',q.nickname,'photo',q.photo_path,
      'bio',q.bio,'selected',exists(select 1 from app_private.experience_choices x
        where (x.scope,x.phase,x.owner,x.peer)=(c.id,'BEFORE',viewer,q.user_id)),
      'mutual',app_private.experience_preview(c.id,q.user_id,viewer)
        and app_private.experience_mutual(c.id,'BEFORE',viewer,q.user_id)) order by q.nickname,q.user_id)
      from public.profiles q join app_private.experience_members r on r.uid=q.user_id and r.cohort=c.id
      where app_private.experience_preview(c.id,viewer,q.user_id)),'[]'))
  from app_private.experience_programs p left join app_private.experience_members m on m.cohort=c.id and m.uid=viewer
  where p.id=c.program
$$;

