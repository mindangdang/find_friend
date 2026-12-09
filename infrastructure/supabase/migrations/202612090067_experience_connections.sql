create table app_private.recall_consent (
  session uuid not null,
  uid uuid not null,
  primary key(session,uid),
  foreign key(session,uid) references app_private.experience_attendance on delete cascade
);
create table app_private.recall_interests (
  session uuid not null,
  owner uuid not null,
  peer uuid not null,
  primary key(session,owner,peer),
  foreign key(session,owner) references app_private.recall_consent on delete cascade,
  foreign key(session,peer) references app_private.recall_consent on delete cascade,
  check(owner<>peer)
);
create index recall_interests_owner_peer on app_private.recall_interests(owner,peer,session);
alter table app_private.recall_interests enable row level security;
revoke all on app_private.recall_interests from public,anon,authenticated;

create table app_private.experience_quality (
  session uuid not null,
  uid uuid not null,
  fun smallint not null check(fun between 1 and 5),
  welcome smallint not null check(welcome between 1 and 5),
  exchange smallint not null check(exchange between 1 and 5),
  host smallint not null check(host between 1 and 5),
  repeat smallint not null check(repeat between 1 and 5),
  review text not null check(length(review)<=500),
  publish boolean not null default false,
  updated_at timestamptz not null,
  primary key(session,uid),
  foreign key(session,uid) references app_private.experience_attendance on delete cascade
);
alter table app_private.recall_consent enable row level security;
alter table app_private.experience_quality enable row level security;
revoke all on app_private.recall_consent,app_private.experience_quality from public,anon,authenticated;

create function app_private.finished_attendance(sid uuid, who uuid) returns boolean
language sql stable set search_path='' as $$
  select app_private.active(who) and exists(
    select 1 from app_private.experience_attendance a join app_private.experience_sessions s on s.id=a.session
    join app_private.experience_cohorts c on c.id=s.cohort
    join app_private.experience_programs p on p.id=c.program
    where a.session=sid and a.uid=who and a.source='HOST' and s.ends_at<=app_private.clock()
      and c.status not in ('DRAFT','CANCELLED') and (not p.fixture or app_private.mock())
      and app_private.v82_partner_public(p.partner))
$$;

create function app_private.recall_allowed(sid uuid, who uuid, other uuid) returns boolean
language sql stable set search_path='' as $$
  select app_private.experience_shared(sid,who,other)
    and app_private.finished_attendance(sid,other)
    and exists(select 1 from app_private.recall_consent x where (x.session,x.uid)=(sid,other))
$$;

create function app_private.recall_mutual(sid uuid, a uuid, b uuid) returns boolean
language sql stable set search_path='' as $$
  select app_private.recall_allowed(sid,a,b) and app_private.recall_allowed(sid,b,a)
    and exists(select 1 from app_private.recall_interests i where (i.session,i.owner,i.peer)=(sid,a,b))
    and exists(select 1 from app_private.recall_interests i where (i.session,i.owner,i.peer)=(sid,b,a))
$$;

create function app_private.recall_relation(a uuid, b uuid) returns boolean
language sql stable set search_path='' as $$
  select exists(select 1 from app_private.recall_interests i where (i.owner,i.peer)=(a,b)
    and app_private.recall_mutual(i.session,a,b))
$$;

create or replace function app_private.v82_people_scope(viewer uuid,target uuid,scope text,sid uuid) returns boolean
language sql stable set search_path='' as $$
  select case scope
    when 'recall' then app_private.recall_mutual(sid,viewer,target)
    when 'program' then app_private.experience_preview(sid,viewer,target)
    when 'attended' then app_private.experience_shared(sid,viewer,target) and exists(
      select 1 from app_private.experience_sessions s join app_private.experience_cohorts c on c.id=s.cohort
      join app_private.experience_programs p on p.id=c.program and app_private.v82_partner_public(p.partner)
      join app_private.experience_members m on m.cohort=c.id and m.uid=target and m.preview and m.agreed=c.version
      where s.id=sid and c.experiment<>'A')
    else app_private.experience_pair(viewer,target) and case scope
      when 'global' then app_private.v7_pair(viewer,target)
        and exists(select 1 from app_private.v7_preferences where user_id=target and discoverable)
      when 'friends' then app_private.v7_met(viewer,target) or app_private.recall_relation(viewer,target)
      when 'community' then app_private.member(target,sid) and
        ((app_private.member(viewer,sid) and app_private.open_group(sid)
            and exists(select 1 from app_private.v7_preferences where user_id=target and discoverable))
          or (app_private.community_preview_open(sid)
            and (app_private.member(viewer,sid) or
              app_private.recruitment_viewer_state(sid,viewer,null,null,false,false,true)='eligible')
            and exists(select 1 from app_private.discovery_preview_consent
              where (scope,context_id,uid)=('community',sid,target))))
      else false end
    end
$$;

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
    'myInterest',mine.owner is not null,'mutual',mine.owner is not null and theirs.owner is not null,
    'canDiscover',app_private.v7_profile(uid,p.user_id) is not null,
    'groups',coalesce((select jsonb_agg(jsonb_build_object('id',g.id,'name',g.name) order by g.name,g.id)
      from public.group_members m join public.groups g on g.id=m.group_id
      where m.user_id=uid and m.left_at is null and app_private.met_in_group(uid,p.user_id,g.id)),'[]'))
    order by r.met_at desc,p.user_id),'[]')
  from ranked r join public.profiles p on p.user_id=r.id
  left join app_private.v7_repeat_interest mine on (mine.owner,mine.peer)=(uid,r.id)
  left join app_private.v7_repeat_interest theirs on (theirs.owner,theirs.peer)=(r.id,uid)
$$;

create function app_private.recall_candidates(sid uuid, who uuid, filters jsonb) returns jsonb
language sql stable set search_path='' as $$
  with options as (
    select coalesce((select array_agg(lower(x)) from jsonb_array_elements_text(coalesce(filters->'terms','[]')) x),'{}') terms,
      lower(nullif(btrim(filters->>'nickname'),'')) nickname,(filters->>'minAge')::int min_age,(filters->>'maxAge')::int max_age,
      coalesce((filters->>'samePod')::boolean,false) same_pod
  ), visible as materialized (
    select p.user_id id,p.nickname,p.bio,case when age_pref.show_age then app_private.age(p.user_id) end age,
      coalesce(tags.labels,'{}') interests,
      exists(
        with assignments as (
          select uid,current room,recorded_at entered,
            lead(recorded_at) over (partition by uid order by recorded_at,id) departed
          from app_private.pod_assignment_events
          where cohort=s.cohort and uid in (who,p.user_id)
        )
        select 1 from assignments a join assignments b on a.room=b.room
        where a.uid=who and b.uid=p.user_id and greatest(a.entered,b.entered)<
          least(coalesce(a.departed,s.ends_at),coalesce(b.departed,s.ends_at),s.ends_at)
      ) same_pod
    from app_private.recall_consent permission join public.profiles p on p.user_id=permission.uid
    join app_private.experience_sessions s on s.id=permission.session
    left join app_private.v82_preferences age_pref on age_pref.uid=p.user_id
    left join lateral (select array_agg(i.label order by i.label) labels from public.user_interests u
      join public.interests i on i.id=u.interest_id where u.user_id=p.user_id) tags on true
    where permission.session=sid and app_private.recall_allowed(sid,who,p.user_id)
  ), ranked as (
    select v.*,0.40*case when o.nickname is not null then 1 else 0 end
      +0.35*v.same_pod::int +0.25*hits.matches/greatest(1,cardinality(o.terms)) score
    from visible v cross join options o
    cross join lateral (select count(*) matches from unnest(o.terms) word
      where strpos(lower(v.bio||' '||array_to_string(v.interests,' ')||' '||v.nickname),word)>0) hits
    where (o.nickname is null or strpos(lower(v.nickname),o.nickname)>0)
      and (o.min_age is null or v.age>=o.min_age) and (o.max_age is null or v.age<=o.max_age)
      and (not o.same_pod or v.same_pod) and (cardinality(o.terms)=0 or hits.matches>0)
    order by score desc,v.nickname,v.id limit 8
  )
  select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'nickname',r.nickname,'age',r.age,
    'bio',r.bio,'interests',r.interests,'samePod',r.same_pod,
    'selected',exists(select 1 from app_private.recall_interests q where (q.session,q.owner,q.peer)=(sid,who,r.id)),
    'mutual',app_private.recall_mutual(sid,who,r.id))
    order by r.score desc,r.nickname,r.id),'[]') from ranked r
$$;

-- Each participant contributes once per program, even after reviewing several sessions.
create function app_private.community_quality_for(pid uuid) returns jsonb
language sql stable set search_path='' as $$
  with eligible as materialized (
    select q.* from app_private.experience_quality q
    join app_private.experience_attendance a on (a.session,a.uid)=(q.session,q.uid) and a.source='HOST'
    join app_private.experience_sessions s on s.id=q.session and s.ends_at<=app_private.clock()
    join app_private.experience_cohorts c on c.id=s.cohort and c.program=pid and c.status not in ('DRAFT','CANCELLED')
  ), per_person as (
    select uid,avg(fun) fun,avg(welcome) welcome,avg(exchange) exchange,avg(host) host,avg(repeat) repeat
    from eligible group by uid
  ), stats as (
    select count(*) n,round(avg(fun),1) fun,round(avg(welcome),1) welcome,round(avg(exchange),1) exchange,
      round(avg(host),1) host,round(avg(repeat),1) repeat from per_person
  )
  select jsonb_build_object('state',case when n=0 then 'none' when n<5 then 'collecting' else 'ready' end,
    'count',case when n>=5 then n when n=0 then 0 end,
    'scores',case when n>=5 then jsonb_build_object('fun',fun,'welcome',welcome,'exchange',exchange,'host',host,'repeat',repeat) end,
    'reviews',case when n>=5 then coalesce((select jsonb_agg(review order by updated_at desc)
      from (select distinct on (uid) uid,review,updated_at from eligible e where e.publish and e.review<>''
        and app_private.active(e.uid) order by uid,updated_at desc) public_reviews
      where public_reviews.uid in (select e.uid from eligible e where e.publish order by e.updated_at desc limit 12)),'[]')
      else '[]'::jsonb end) from stats
$$;

create function public.community_quality(ids uuid[]) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if coalesce(cardinality(ids),0)>60 then raise exception '활동을 60개까지 확인할 수 있어요.'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'quality',app_private.community_quality_for(c.program))),'[]')
    from app_private.experience_cohorts c join app_private.experience_programs p on p.id=c.program
    where c.id=any(ids) and app_private.experience_public(c) and app_private.v82_partner_public(p.partner));
end $$;
revoke all on function public.community_quality(uuid[]) from public,anon,authenticated;
grant execute on function public.community_quality(uuid[]) to anon,authenticated;

create function public.experience_connections(action text, body jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  who uuid:=auth.uid(); sid uuid; other uuid; cohort_id uuid; q app_private.experience_quality;
  filters jsonb; program app_private.experience_programs;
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
  if not app_private.finished_attendance(sid,who) then raise exception '운영자가 확인한 참석 기록이 필요해요.'; end if;

  if action='report_session' then
    select s.cohort into cohort_id from app_private.experience_sessions s where s.id=sid;
    if other is null then
      select coalesce(s.applicant,p.created_by) into other
        from app_private.experience_cohorts c join app_private.experience_programs p on p.id=c.program
        left join app_private.v82_partners s on s.id=p.partner where c.id=cohort_id;
    elsif not app_private.recall_allowed(sid,who,other) then
      raise exception '신고 대상을 확인해 주세요.';
    end if;
    if other is null or other=who then raise exception '신고 대상을 확인해 주세요.'; end if;
    perform app_private.report_experience(who,other,cohort_id,sid,'session','',body);
    return 'true';
  end if;
  if action='status' then
    select * into q from app_private.experience_quality where (session,uid)=(sid,who);
    return jsonb_build_object(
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
revoke all on function public.experience_connections(text,jsonb) from public,anon,authenticated;
grant execute on function public.experience_connections(text,jsonb) to authenticated;
