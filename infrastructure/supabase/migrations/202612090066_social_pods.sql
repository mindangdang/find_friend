create table app_private.social_pods (
  id uuid primary key default gen_random_uuid(),
  cohort uuid not null references app_private.experience_cohorts,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  unique(cohort,id)
);
create index social_pods_cohort on app_private.social_pods(cohort,created_at,id);

create table app_private.pod_participation (
  cohort uuid not null,
  uid uuid not null,
  enabled boolean not null default true,
  pod uuid,
  excluded uuid[] not null default '{}',
  joined_at timestamptz not null default now(),
  primary key(cohort,uid),
  foreign key(cohort,uid) references app_private.experience_members on delete cascade,
  foreign key(cohort,pod) references app_private.social_pods(cohort,id),
  check(enabled or pod is null)
);
create index pod_participation_room on app_private.pod_participation(pod) where pod is not null;

create table app_private.pod_preferences (
  cohort uuid not null,
  owner uuid not null,
  peer uuid not null,
  primary key(cohort,owner,peer),
  foreign key(cohort,owner) references app_private.pod_participation on delete cascade,
  foreign key(cohort,peer) references app_private.pod_participation on delete cascade,
  check(owner<>peer)
);

create table app_private.pod_assignment_events (
  id bigint generated always as identity primary key,
  cohort uuid not null,
  uid uuid not null,
  previous uuid,
  current uuid,
  version integer,
  recorded_at timestamptz not null default app_private.clock()
);

create index pod_assignment_events_member on app_private.pod_assignment_events(cohort,uid,recorded_at,id);

alter table app_private.social_pods enable row level security;
alter table app_private.pod_participation enable row level security;
alter table app_private.pod_preferences enable row level security;
alter table app_private.pod_assignment_events enable row level security;
revoke all on app_private.social_pods,app_private.pod_participation,
  app_private.pod_preferences,app_private.pod_assignment_events from public,anon,authenticated;

alter table app_private.activity_conversation_posts drop constraint activity_conversation_posts_scope_check;
alter table app_private.activity_conversation_posts add check(scope in ('program','community','private','pod'));

create function app_private.pod_eligible(cid uuid, who uuid) returns boolean
language sql stable set search_path='' as $$
  select app_private.active(who) and exists(
    select 1 from app_private.experience_members m
    join app_private.experience_cohorts c on c.id=m.cohort
    join app_private.experience_programs p on p.id=c.program
    where (m.cohort,m.uid)=(cid,who) and m.state='CONFIRMED' and m.agreed=c.version
      and c.status in ('RECRUITING','CLOSED','COMPLETED') and (not p.fixture or app_private.mock())
      and app_private.v82_partner_public(p.partner))
$$;

create function app_private.pod_preference_visible(cid uuid, a uuid, b uuid) returns boolean
language sql stable set search_path='' as $$
  select a<>b and app_private.pod_eligible(cid,b) and not app_private.discovery_blocked(a,b)
    and exists(select 1 from app_private.pod_participation x where (x.cohort,x.uid)=(cid,b) and x.enabled)
    and exists(select 1 from app_private.discovery_preview_consent d
      where (d.scope,d.context_id,d.uid)=('program',cid,b))
$$;

create function app_private.pod_pair_score(cid uuid, a uuid, b uuid) returns numeric
language sql stable set search_path='' as $$
  select 0.40*(0.8*least(1.0,(select count(*) from public.user_interests x
    join public.user_interests y using(interest_id) where (x.user_id,y.user_id)=(a,b))/3.0)
    +0.2*app_private.ages_compatible(a,b)::int)
    +0.25*(exists(select 1 from app_private.pod_preferences x join app_private.pod_preferences y
      on (x.cohort,x.owner,x.peer)=(y.cohort,y.peer,y.owner)
      where (x.cohort,x.owner,x.peer)=(cid,a,b)
        and app_private.pod_preference_visible(cid,a,b) and app_private.pod_preference_visible(cid,b,a)))::int
    +0.15*(not app_private.v7_met(a,b) and not exists(
      select 1 from app_private.experience_attendance x join app_private.experience_attendance y using(session)
      where x.uid=a and y.uid=b and x.source='HOST' and y.source='HOST'))::int
$$;

create function app_private.pod_fit(cid uuid, room uuid, who uuid, members uuid[]) returns boolean
language sql stable set search_path='' as $$
  select not exists(select 1 from unnest(members) m(uid) where app_private.discovery_blocked(who,m.uid))
    and not exists(select 1 from app_private.pod_participation p
      where (p.cohort,p.uid)=(cid,who) and room=any(p.excluded))
    and not exists(select 1 from app_private.pod_participation previous
      join app_private.pod_participation other on other.cohort=previous.cohort
      where previous.cohort=cid and previous.uid=who and other.uid=any(members)
        and ((other.pod=any(previous.excluded)) or previous.excluded && other.excluded
          or (previous.pod=any(other.excluded))))
$$;

create function app_private.pod_record_assignment() returns trigger
language plpgsql set search_path='' as $$
declare revision int;
begin
  if old.pod is not distinct from new.pod then return new; end if;
  update app_private.social_pods set version=version+1 where id=old.pod;
  update app_private.social_pods set version=version+1 where id=new.pod returning version into revision;
  insert into app_private.pod_assignment_events(cohort,uid,previous,current,version)
    values(new.cohort,new.uid,old.pod,new.pod,revision);
  return new;
end $$;
create trigger pod_record_assignment after update of pod on app_private.pod_participation
for each row execute function app_private.pod_record_assignment();

create function app_private.pod_score_between(scores jsonb, a uuid, b uuid) returns numeric
language sql immutable strict set search_path='' as $$
  select (scores->>(least(a,b)::text||greatest(a,b)::text))::numeric
$$;

create function app_private.pod_group_score(scores jsonb, members uuid[]) returns numeric
language sql stable set search_path='' as $$
  with individual as (
    select a.uid,avg(app_private.pod_score_between(scores,a.uid,b.uid)) fit
    from unnest(members) a(uid) cross join unnest(members) b(uid)
    where a.uid<>b.uid group by a.uid
  )
  select avg(fit)+0.20*(1-coalesce(max(fit)-min(fit),0)) from individual
$$;

create function app_private.pod_improve(scores jsonb, plan jsonb) returns jsonb
language plpgsql stable set search_path='' as $$
declare left_room uuid[]; right_room uuid[]; trial_left uuid[]; trial_right uuid[];
  best_left uuid[]; best_right uuid[]; a uuid; b uuid; baseline numeric; candidate numeric; offset_at int;
begin
  -- One pass over neighboring groups. Already published groups never enter this plan.
  for offset_at in 0..jsonb_array_length(plan)-2 loop
    left_room:=array(select value::uuid from jsonb_array_elements_text(plan->offset_at));
    right_room:=array(select value::uuid from jsonb_array_elements_text(plan->(offset_at+1)));
    baseline:=app_private.pod_group_score(scores,left_room)+app_private.pod_group_score(scores,right_room);
    best_left:=left_room;
    best_right:=right_room;
    foreach a in array left_room loop
      foreach b in array right_room loop
        if exists(select 1 from unnest(left_room) x where x<>a and app_private.pod_score_between(scores,b,x) is null)
          or exists(select 1 from unnest(right_room) x where x<>b and app_private.pod_score_between(scores,a,x) is null)
          then continue; end if;
        trial_left:=array_replace(left_room,a,b);
        trial_right:=array_replace(right_room,b,a);
        candidate:=app_private.pod_group_score(scores,trial_left)+app_private.pod_group_score(scores,trial_right);
        if candidate>baseline then
          baseline:=candidate;
          best_left:=trial_left;
          best_right:=trial_right;
        end if;
      end loop;
    end loop;
    plan:=jsonb_set(plan,array[offset_at::text],to_jsonb(best_left));
    plan:=jsonb_set(plan,array[(offset_at+1)::text],to_jsonb(best_right));
  end loop;
  return plan;
end $$;

create function app_private.pod_reconcile(cid uuid) returns void
language plpgsql set search_path='' as $$
declare
  waiting uuid[]; pool uuid[]; members uuid[]; seed uuid; candidate uuid;
  plan jsonb:='[]'; planned_room jsonb; scores jsonb;
  room record; room_id uuid; target_size int; target_floor int; first_start timestamptz;
begin
  perform app_private.lock_state();
  update app_private.pod_participation p set pod=null
    where p.cohort=cid and p.pod is not null and not app_private.pod_eligible(cid,p.uid);

  -- Preserve the safest existing assignments when a new block separates a pair.
  for room in select b.uid,b.pod from app_private.pod_participation a
    join app_private.pod_participation b on b.pod=a.pod and a.uid<b.uid
    where a.cohort=cid and app_private.discovery_blocked(a.uid,b.uid) order by b.uid
  loop
    update app_private.pod_participation set pod=null,excluded=array_append(excluded,room.pod)
      where (cohort,uid,pod)=(cid,room.uid,room.pod);
  end loop;

  select array_agg(p.uid order by p.joined_at,p.uid) into waiting
    from app_private.pod_participation p where p.cohort=cid and p.enabled and p.pod is null
      and app_private.pod_eligible(cid,p.uid);
  if waiting is null then return; end if;
  select min(starts_at) into first_start from app_private.experience_sessions where cohort=cid;
  target_floor:=case when first_start<=app_private.clock()+interval '24 hours' then 3 else 4 end;

  -- Fill existing rooms up to the default size without reshuffling their members.
  for room in select g.id,coalesce(array_agg(p.uid order by p.uid) filter(where p.uid is not null),'{}') roster
    from app_private.social_pods g left join app_private.pod_participation p on p.pod=g.id
    where g.cohort=cid group by g.id order by g.created_at,g.id
  loop
    members:=room.roster;
    while cardinality(members) between 1 and 3 and cardinality(waiting)>0 loop
      select q.uid into candidate from unnest(waiting) with ordinality q(uid,position)
        where app_private.pod_fit(cid,room.id,q.uid,members)
        order by (select avg(app_private.pod_pair_score(cid,q.uid,m)) from unnest(members) m) desc,q.position limit 1;
      exit when candidate is null;
      update app_private.pod_participation set pod=room.id,joined_at=app_private.clock() where (cohort,uid)=(cid,candidate);
      waiting:=array_remove(waiting,candidate);
      members:=array_append(members,candidate);
    end loop;
  end loop;

  if cardinality(waiting)<target_floor then return; end if;
  -- Evaluate each eligible pair once per plan. Missing entries represent forbidden pairs.
  select coalesce(jsonb_object_agg(a::text||b::text,app_private.pod_pair_score(cid,a,b)),'{}') into scores
    from unnest(waiting) a cross join unnest(waiting) b
    where a<b and app_private.pod_fit(cid,null,a,array[b]);

  -- Try constrained people first. A failed seed never consumes feasible candidates.
  pool:=waiting;
  while cardinality(waiting)>=target_floor and cardinality(pool)>0 loop
    if cardinality(waiting)=7 then target_floor:=3; end if;
    target_size:=case cardinality(waiting) when 5 then 5 when 6 then 6 when 10 then 5 else 4 end;
    select q.uid into seed from unnest(pool) with ordinality q(uid,position)
      order by (select count(*) from unnest(waiting) w(uid)
        where app_private.pod_score_between(scores,q.uid,w.uid) is not null),q.position limit 1;
    pool:=array_remove(pool,seed);
    members:=array[seed];
    while cardinality(members)<target_size loop
      select q.uid into candidate from unnest(waiting) with ordinality q(uid,position)
        cross join lateral (
          select count(fit) compatible,0.8*avg(fit)+0.2*min(fit) fit
          from (select app_private.pod_score_between(scores,q.uid,m) fit from unnest(members) m) pair
        ) ranking
        where ranking.compatible=cardinality(members)
        order by ranking.fit desc,q.position limit 1;
      exit when candidate is null;
      members:=array_append(members,candidate);
    end loop;
    if cardinality(members)<target_floor then continue; end if;
    plan:=plan||jsonb_build_array(to_jsonb(members));
    waiting:=array(select x from unnest(waiting) with ordinality w(x,n) where x<>all(members) order by n);
    pool:=array(select x from unnest(pool) with ordinality w(x,n) where x<>all(members) order by n);
  end loop;
  for planned_room in select value from jsonb_array_elements(app_private.pod_improve(scores,plan)) loop
    members:=array(select value::uuid from jsonb_array_elements_text(planned_room));
    insert into app_private.social_pods(cohort,created_at) values(cid,app_private.clock()) returning id into room_id;
    update app_private.pod_participation set pod=room_id,joined_at=app_private.clock() where cohort=cid and uid=any(members);
  end loop;
end $$;

create function app_private.pod_conversation_member(room uuid, who uuid) returns boolean
language sql stable set search_path='' as $$
  select exists(select 1 from app_private.pod_participation p
    where p.pod=room and p.uid=who and p.enabled and app_private.pod_eligible(p.cohort,who)
      and not exists(select 1 from app_private.pod_participation peer
        where peer.pod=room and peer.uid<>who and app_private.pod_eligible(p.cohort,peer.uid)
          and app_private.discovery_blocked(who,peer.uid)))
$$;

create or replace function app_private.experience_rescind_pair(actor_id uuid,peer_id uuid) returns void
language plpgsql security definer set search_path='' as $$
declare item record;
begin
  if peer_id is null then return; end if;
  perform app_private.lock_state();
  for item in select c.id,
      case when a.requires=b.uid then a.uid when b.requires=a.uid then b.uid else b.uid end target
    from app_private.experience_cohorts c
      join app_private.experience_members a on a.cohort=c.id and a.uid=actor_id and a.state<>'CANCELLED'
      join app_private.experience_members b on b.cohort=c.id and b.uid=peer_id and b.state<>'CANCELLED'
    where c.status in ('RECRUITING','CLOSED')
      -- Independent enrollments in a cohort with optional pods remain valid.
      and (a.requires=b.uid or b.requires=a.uid or not exists(
        select 1 from app_private.pod_participation first_member
        join app_private.pod_participation second_member on second_member.cohort=first_member.cohort
        where (first_member.cohort,first_member.uid,second_member.uid)=(c.id,a.uid,b.uid)
          and first_member.enabled and second_member.enabled))
      and exists(
      select 1 from app_private.experience_sessions s where s.cohort=c.id and s.starts_at>app_private.clock())
  loop
    perform app_private.experience_cancel_member(item.id,item.target,null);
  end loop;
end $$;

create function app_private.pod_safety_move(actor uuid, peer uuid) returns void
language plpgsql set search_path='' as $$
begin
  update app_private.pod_participation self
    set pod=null,excluded=array_append(self.excluded,self.pod),joined_at=app_private.clock()
    from app_private.pod_participation other
    where self.uid=actor and other.uid=peer and self.pod=other.pod;
end $$;

alter table app_private.activity_report_evidence drop constraint activity_report_evidence_kind_check;
alter table app_private.activity_report_evidence add check(kind in ('post','introduction','pod_member','program','session'));
alter table app_private.activity_report_evidence add column cohort uuid references app_private.experience_cohorts,
  add column category text;

create function app_private.report_experience(actor uuid, target uuid, cid uuid, source_id uuid,
  evidence_kind text, evidence text, details jsonb) returns void
language plpgsql set search_path='' as $$
declare report_id uuid; reason text:=btrim(coalesce(details->>'text',''));
  category text:=coalesce(details->>'category','OTHER'); current_time_at timestamptz:=app_private.clock();
begin
  if length(reason) not between 1 and 400 or category not in (
      'CONTACT','SEXUAL','HARASSMENT','DISRUPTION','SALES','PRIVACY','NO_SHOW','OPERATOR','OTHER') then
    raise exception '신고 유형과 사유를 확인해 주세요.'; end if;
  select r.id into report_id from app_private.activity_report_evidence e
    join public.reports r on r.id=e.report
    where (r.reporter,r.target_user,e.source,e.kind)=(actor,target,source_id,evidence_kind);
  if report_id is null then
    if (select count(*) from public.reports where reporter=actor and created_at>=current_time_at-interval '1 day')>=8 then
      raise exception '오늘 신고 횟수를 모두 사용했어요.'; end if;
    insert into public.reports(reporter,target_user,reason,created_at)
      values(actor,target,category||' · '||reason,current_time_at) returning id into report_id;
    insert into app_private.activity_report_evidence(report,source,kind,body,cohort,category)
      values(report_id,source_id,evidence_kind,evidence,cid,category);
    perform app_private.event(actor,'EXPERIENCE_REPORT',report_id);
  end if;
  if details->'protect'='true' or details->'block'='true' then
    perform app_private.pod_safety_move(actor,target);
  end if;
  if details->'block'='true' then
    insert into public.user_blocks(blocker,blocked,created_at) values(actor,target,current_time_at) on conflict do nothing;
    update public.group_invitations set status='DECLINED' where status='PENDING'
      and (sender,invitee) in ((actor,target),(target,actor));
  end if;
end $$;

create function public.social_pods(action text, body jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  who uuid:=auth.uid(); cid uuid; room_id uuid; target_uid uuid; post_id uuid;
  posted app_private.activity_conversation_posts; mine app_private.pod_participation;
  content text; requested_enable boolean; current_time_at timestamptz:=app_private.clock();
begin
  if not app_private.active(who) then raise exception '가입 및 인증을 완료해 주세요.'; end if;
  if jsonb_typeof(body) is distinct from 'object' or length(body::text)>2000 then
    raise exception '요청 내용을 확인해 주세요.'; end if;

  perform app_private.lock_state();
  perform app_private.limit_action(who,'social_pods',60);
  cid:=(body->>'cohort')::uuid;
  room_id:=(body->>'context')::uuid;
  target_uid:=(body->>'peer')::uuid;
  post_id:=(body->>'id')::uuid;
  content:=btrim(coalesce(body->>'text',''));

  if action is null then raise exception '소그룹 요청을 확인해 주세요.'; end if;
  if action in ('conversation','post','report_post','block_post') then
    if not app_private.pod_conversation_member(room_id,who) then raise exception '열 수 없는 대화예요.'; end if;
    select * into mine from app_private.pod_participation p where (p.pod,p.uid)=(room_id,who);
    if action='conversation' then
      return jsonb_build_object('context',null,'posts',coalesce((
        select jsonb_agg(jsonb_build_object('id',p.id,'text',p.body,'nickname',p.nickname,'mine',p.author=who,
          'role',null,'createdAt',p.created_at) order by p.created_at,p.id)
        from (select m.*,pr.nickname from app_private.activity_conversation_posts m
          join public.profiles pr on pr.user_id=m.author
          where (m.scope,m.context_id)=('pod',room_id) and m.created_at>=mine.joined_at
            and app_private.pod_conversation_member(room_id,m.author)
          order by m.created_at desc,m.id desc limit 50) p),'[]'));
    end if;
    if action='post' then
      if length(content) not between 1 and 400 then raise exception '메시지 길이를 확인해 주세요.'; end if;
      if (select count(*) from app_private.activity_conversation_posts where author=who
        and created_at>=current_time_at-interval '1 hour')>=20 then raise exception '잠시 후 다시 보내 주세요.'; end if;
      insert into app_private.activity_conversation_posts(author,scope,context_id,body,created_at)
        values(who,'pod',room_id,content,current_time_at);
      return 'true';
    end if;
    select * into posted from app_private.activity_conversation_posts p
      where p.id=post_id and (p.scope,p.context_id)=('pod',room_id) and p.author<>who
        and p.created_at>=mine.joined_at and app_private.pod_conversation_member(room_id,p.author);
    if posted.id is null then raise exception '대상 메시지를 확인해 주세요.'; end if;
    target_uid:=posted.author;
    cid:=mine.cohort;
  elsif action not in ('status','opt','prefer','move','report_member','block_member','report_program') then
    raise exception '소그룹 요청을 확인해 주세요.';
  elsif action<>'report_program' and not app_private.pod_eligible(cid,who) then
    if action='status' then return jsonb_build_object('eligible',false,'enabled',false,'room',null,'people','[]'); end if;
    raise exception '참가 확정과 약관 동의를 확인해 주세요.';
  end if;

  if action in ('report_post','block_post','report_member','block_member') then
    if action in ('report_member','block_member') and not exists(
      select 1 from app_private.pod_participation a join app_private.pod_participation b on b.pod=a.pod
      where (a.cohort,a.uid,b.uid)=(cid,who,target_uid) and who<>target_uid
        and app_private.pod_conversation_member(a.pod,who) and app_private.pod_conversation_member(b.pod,target_uid)) then
      raise exception '신고 대상을 확인해 주세요.';
    end if;
    if action in ('block_post','block_member') then
      perform app_private.pod_safety_move(who,target_uid);
      insert into public.user_blocks(blocker,blocked,created_at) values(who,target_uid,current_time_at) on conflict do nothing;
      update public.group_invitations set status='DECLINED' where status='PENDING'
        and (sender,invitee) in ((who,target_uid),(target_uid,who));
    else
      perform app_private.report_experience(who,target_uid,cid,coalesce(posted.id,
        (select p.pod from app_private.pod_participation p where (p.cohort,p.uid)=(cid,who))),
        case when posted.id is null then 'pod_member' else 'post' end,coalesce(posted.body,''),body);
    end if;
    return 'true';
  end if;

  if action='report_program' then
    if not (app_private.activity_context_visible(who,'program',cid) or app_private.pod_eligible(cid,who)) then
      raise exception '신고할 활동을 확인해 주세요.'; end if;
    if target_uid is null then
      select coalesce(s.applicant,p.created_by) into target_uid
        from app_private.experience_cohorts c join app_private.experience_programs p on p.id=c.program
        left join app_private.v82_partners s on s.id=p.partner where c.id=cid;
    elsif not app_private.activity_person_visible(who,target_uid,'program',cid) then
      raise exception '신고 대상을 확인해 주세요.';
    end if;
    if target_uid is null or target_uid=who then raise exception '신고 대상을 확인해 주세요.'; end if;
    perform app_private.report_experience(who,target_uid,cid,cid,'program','',body);
    return 'true';
  end if;

  if action='opt' then
    if jsonb_typeof(body->'enabled') is distinct from 'boolean' then raise exception '교류 동의를 확인해 주세요.'; end if;
    requested_enable:=(body->>'enabled')::boolean;
    insert into app_private.pod_participation(cohort,uid,enabled,joined_at) values(cid,who,requested_enable,current_time_at)
      on conflict(cohort,uid) do update set enabled=excluded.enabled,
        pod=case when excluded.enabled then pod_participation.pod end,
        joined_at=case when excluded.enabled and not pod_participation.enabled then excluded.joined_at
          else pod_participation.joined_at end;
    if not requested_enable then delete from app_private.pod_preferences p where p.cohort=cid and who in (p.owner,p.peer); end if;
    -- The status request closes the enrollment window and starts automatic planning.
    return 'true';
  end if;
  if action='prefer' then
    if body->'enabled'='true' then
      if not app_private.pod_preference_visible(cid,who,target_uid) or not exists(
        select 1 from app_private.pod_participation where (cohort,uid)=(cid,who) and enabled and pod is null) then
        raise exception '편성 전 공개에 동의한 참가자만 선택할 수 있어요.'; end if;
      if (select count(*) from app_private.pod_preferences where (cohort,owner)=(cid,who))>=3 and not exists(
        select 1 from app_private.pod_preferences q where (q.cohort,q.owner,q.peer)=(cid,who,target_uid)) then
        raise exception '최대 3명까지 선택할 수 있어요.'; end if;
      insert into app_private.pod_preferences values(cid,who,target_uid) on conflict do nothing;
    elsif body->'enabled'='false' then
      delete from app_private.pod_preferences p where (p.cohort,p.owner,p.peer)=(cid,who,target_uid);
    else raise exception '그룹 선호를 확인해 주세요.'; end if;
    return 'true';
  end if;
  if action='move' then
    update app_private.pod_participation p set pod=null,excluded=array_append(p.excluded,p.pod),joined_at=current_time_at
      where (p.cohort,p.uid)=(cid,who) and p.pod is not null;
    return 'true';
  end if;

  if exists(select 1 from app_private.pod_participation p where (p.cohort,p.uid)=(cid,who) and p.enabled)
    and (exists(select 1 from app_private.social_pods g where g.cohort=cid)
      or exists(select 1 from app_private.experience_sessions s where s.cohort=cid and s.starts_at<=current_time_at+interval '24 hours')
      or exists(select 1 from app_private.pod_participation p where p.cohort=cid and p.enabled
        and p.joined_at<=current_time_at-interval '20 minutes')) then
    perform app_private.pod_reconcile(cid);
  end if;
  select * into mine from app_private.pod_participation p where (p.cohort,p.uid)=(cid,who);
  return jsonb_build_object('eligible',true,'enabled',coalesce(mine.enabled,false),
    'room',case when app_private.pod_conversation_member(mine.pod,who) then mine.pod end,
    'people',coalesce((select jsonb_agg(jsonb_build_object('id',p.uid,'nickname',pr.nickname,
      'selected',exists(select 1 from app_private.pod_preferences s where (s.cohort,s.owner,s.peer)=(cid,who,p.uid)))
      order by pr.nickname,p.uid) from app_private.pod_participation p join public.profiles pr on pr.user_id=p.uid
      where mine.enabled and p.cohort=cid and p.uid<>who and app_private.pod_eligible(cid,p.uid)
        and not app_private.discovery_blocked(who,p.uid)
        and (p.pod=mine.pod or mine.pod is null and app_private.pod_preference_visible(cid,who,p.uid))),'[]'));
end $$;

revoke all on function public.social_pods(text,jsonb) from public,anon,authenticated;
grant execute on function public.social_pods(text,jsonb) to authenticated;

create function app_private.pod_maintenance() returns void
language plpgsql security definer set search_path='' as $$
declare context_id uuid;
begin
  for context_id in
    select p.cohort from app_private.pod_participation p
    join app_private.experience_cohorts c on c.id=p.cohort and c.status in ('RECRUITING','CLOSED')
    where p.enabled and p.pod is null and app_private.pod_eligible(p.cohort,p.uid)
      and (p.joined_at<=app_private.clock()-interval '20 minutes' or exists(
        select 1 from app_private.experience_sessions s where s.cohort=p.cohort
          and s.starts_at<=app_private.clock()+interval '24 hours'))
    group by p.cohort having count(*)>=3 order by min(p.joined_at),p.cohort limit 20
  loop
    perform app_private.pod_reconcile(context_id);
  end loop;
end $$;
revoke all on function app_private.pod_maintenance() from public,anon,authenticated;
select cron.schedule('dongne-social-pods','*/5 * * * *','select app_private.pod_maintenance()');
