create function app_private.experience_record(cid uuid,actor_id uuid,event_name text) returns void
language sql set search_path='' as $$
  insert into app_private.experience_events(cohort,actor,event,fixture)
  select cid,actor_id,event_name,p.fixture from app_private.experience_cohorts c
  join app_private.experience_programs p on p.id=c.program where c.id=cid
$$;

create function app_private.experience_financial_event(cid uuid,who uuid,reviewer uuid,next_state text) returns void
language plpgsql set search_path='' as $$
declare last_event app_private.experience_finance; value integer; demo boolean;
begin
  select * into last_event from app_private.experience_finance where cohort=cid and uid=who order by id desc limit 1;
  if last_event.state=next_state then return; end if;
  if next_state='COLLECTED' and (last_event.state is null or last_event.state='REFUNDED') then
    select c.price,p.fixture into value,demo from app_private.experience_cohorts c
      join app_private.experience_programs p on p.id=c.program where c.id=cid;
    insert into app_private.experience_finance(cohort,uid,amount,state,paid_via,actor)
      values(cid,who,value,next_state,case when demo then 'MOCK' else 'MANUAL' end,reviewer);
  elsif (last_event.state,next_state) in (('COLLECTED','REFUND_PENDING'),('REFUND_PENDING','REFUNDED')) then
    insert into app_private.experience_finance(cohort,uid,amount,state,paid_via,actor)
      values(cid,who,last_event.amount,next_state,last_event.paid_via,reviewer);
  else
    raise exception '결제와 환불 확인 순서를 확인해 주세요.';
  end if;
  perform app_private.experience_record(cid,reviewer,'payment_'||lower(next_state));
end $$;

create function app_private.experience_cancel_member(cid uuid,who uuid,actor_id uuid) returns void
language plpgsql set search_path='' as $$
declare affected uuid;
begin
  -- A required chain cannot survive a withdrawal. Other preferences remain intact.
  for affected in with recursive chain(uid) as (
    select who union select m.uid from app_private.experience_members m join chain x on m.requires=x.uid
    where m.cohort=cid and m.state<>'CANCELLED')
    select uid from chain
  loop
    update app_private.experience_members set state='CANCELLED',preview=false,agreed=null,hold_until=null
      where cohort=cid and uid=affected and state<>'CANCELLED';
    if found then
      if app_private.experience_payment(cid,affected)='COLLECTED' then
        perform app_private.experience_financial_event(cid,affected,actor_id,'REFUND_PENDING');
      end if;
      perform app_private.experience_record(cid,actor_id,'cancelled');
    end if;
  end loop;
end $$;

create function app_private.experience_check_seat(c app_private.experience_cohorts,who uuid) returns void
language plpgsql stable set search_path='' as $$
begin
  if not app_private.active(who) or exists(
    select 1 from app_private.experience_members m where m.cohort=c.id and m.uid<>who
    and app_private.experience_state(m) in ('CONFIRMED','PAYMENT_PENDING','OFFERED','WAITING_TERMS')
    and app_private.discovery_blocked(who,m.uid)) then raise exception '이 반에 참여하기 어려워요. 다른 일정을 확인해 주세요.'; end if;
  if exists(select 1 from app_private.experience_sessions s where s.cohort=c.id
    and app_private.v7_conflict(who,s.starts_at,s.ends_at,c.id)) then
    raise exception '같은 시간에 확정된 약속이 있어요. 다른 일정을 골라 주세요.'; end if;
end $$;

create function app_private.experience_settle(c app_private.experience_cohorts,who uuid) returns void
language plpgsql set search_path='' as $$
declare m app_private.experience_members; r app_private.experience_members; target uuid;
begin
  select * into m from app_private.experience_members where cohort=c.id and uid=who;
  if m.agreed is distinct from c.version or m.state in ('CONFIRMED','CANCELLED','OFFERED')
    or (c.price>0 and (app_private.experience_payment(c.id,who)<>'COLLECTED' or m.hold_until<=app_private.clock()))
    then return; end if;
  if m.requires is not null then
    select * into r from app_private.experience_members where cohort=c.id and uid=m.requires;
    if not app_private.experience_pair(who,r.uid) or not exists(
      select 1 from app_private.experience_sessions ss where ss.cohort=c.source
        and app_private.experience_shared(ss.id,who,r.uid)
        and app_private.experience_mutual(ss.id,'AFTER',who,r.uid)) then raise exception '공동 참여 조건을 다시 확인해 주세요.'; end if;
    if r.agreed is distinct from c.version or r.state not in ('WAITING_TERMS','PAYMENT_PENDING','CONFIRMED')
      or r.requires is not null and r.requires<>who
      or (c.price>0 and app_private.experience_payment(c.id,r.uid)<>'COLLECTED')
      or (r.state='PAYMENT_PENDING' and r.hold_until<=app_private.clock()) then return; end if;
  end if;
  for target in
    select uid from app_private.experience_members where cohort=c.id and state not in ('CONFIRMED','CANCELLED')
      and (uid=who or uid=m.requires or (requires=who and agreed=c.version
        and exists(select 1 from app_private.experience_sessions ss where ss.cohort=c.source
          and app_private.experience_shared(ss.id,uid,who)
          and app_private.experience_mutual(ss.id,'AFTER',uid,who))
        and (c.price=0 or app_private.experience_payment(c.id,uid)='COLLECTED') and
          (hold_until is null or hold_until>app_private.clock())))
  loop
    perform app_private.experience_check_seat(c,target);
    update app_private.experience_members set state='CONFIRMED',hold_until=null where cohort=c.id and uid=target;
    perform app_private.experience_record(c.id,target,'confirmed');
  end loop;
end $$;

create function app_private.experience_participation(action text,body jsonb,who uuid) returns jsonb
language plpgsql set search_path='' as $$
declare c app_private.experience_cohorts; m app_private.experience_members; s app_private.experience_sessions;
  cid uuid:=(body->>'id')::uuid; target_peer uuid:=(body->>'peer')::uuid; scope_id uuid; stage text;
  choice_mode text:=body->>'mode'; seen_at timestamptz:=app_private.clock(); enabled boolean;
begin
  if action='wish' then
    if not exists(select 1 from app_private.intent_activities where id=body->>'activity' and active)
      then raise exception '활동 카탈로그에서 골라 주세요.'; end if;
    if (select count(*) from app_private.experience_wishes where uid=who)>=20 then raise exception '희망 활동은 20개까지 저장할 수 있어요.'; end if;
    insert into app_private.experience_wishes values(who,body->>'activity',btrim(body->>'region')) on conflict do nothing;
    return 'true';
  end if;

  if action in ('after_choice','preference','skip_preference','feedback','self_attendance') then
    select * into s from app_private.experience_sessions where id=cid;
    if not found then raise exception '일정을 확인해 주세요.'; end if;
    cid:=s.cohort;
  end if;
  select * into c from app_private.experience_cohorts where id=cid;
  if not found or not exists(select 1 from app_private.experience_programs p where p.id=c.program
    and (not p.fixture or app_private.mock())) then raise exception '프로그램을 확인해 주세요.'; end if;
  select * into m from app_private.experience_members where cohort=cid and uid=who;

  if action='cancel' then
    if m.uid is null then raise exception '신청 내역을 확인해 주세요.'; end if;
    if exists(select 1 from app_private.experience_sessions x where x.cohort=c.id and x.starts_at<=seen_at) then
      raise exception '프로그램 시작 후 취소는 운영자에게 문의해 주세요.';
    end if;
    perform app_private.experience_cancel_member(cid,who,who);
  elsif action in ('apply','accept','independent') then
    if c.status<>'RECRUITING' or seen_at<c.opens_at or seen_at>=c.closes_at
      or not exists(select 1 from app_private.experience_sessions where cohort=cid)
      or c.version is distinct from (body->>'version')::int then raise exception '모집 상태와 변경된 조건을 확인해 주세요.'; end if;
    if m.agreed=c.version and app_private.experience_state(m) in ('CONFIRMED','PAYMENT_PENDING','WAITING_TERMS')
      then return app_private.experience_detail(c,who,false); end if;
    if not ((action='apply' and c.kind='TRIAL') or (action='accept' and c.kind='SEASON'
      and coalesce(m.state in ('OFFERED','WAITING_TERMS','PAYMENT_PENDING'),false))
      or (action='independent' and c.kind='SEASON' and coalesce(m.state='CANCELLED' and m.requires is not null,false)))
      then raise exception '참가 제안을 확인해 주세요.'; end if;
    if app_private.experience_state(m)='EXPIRED' and app_private.experience_payment(cid,who)='COLLECTED'
      then raise exception '결제 기한이 만료됐어요. 운영자에게 환불을 문의해 주세요.'; end if;
    if app_private.experience_payment(cid,who)='REFUND_PENDING' then raise exception '환불 확인 후 다시 참여할 수 있어요.'; end if;
    if (select count(*) from app_private.experience_members x where x.cohort=cid and x.uid<>who
      and app_private.experience_state(x) in ('CONFIRMED','PAYMENT_PENDING','OFFERED','WAITING_TERMS'))>=c.capacity
      then raise exception '정원이 찼어요.'; end if;
    perform app_private.experience_check_seat(c,who);
    insert into app_private.experience_members(cohort,uid,state,agreed,hold_until,experiment)
      values(cid,who,case when c.price=0 then 'WAITING_TERMS' else 'PAYMENT_PENDING' end,c.version,
        case when c.price>0 then least(c.closes_at,seen_at+interval '24 hours') end,c.experiment)
      on conflict(cohort,uid) do update set state=excluded.state,agreed=excluded.agreed,hold_until=excluded.hold_until,
      requires=case when action='independent' then null else experience_members.requires end;
    perform app_private.experience_record(cid,who,case action
      when 'apply' then 'applied' when 'independent' then 'independent' else 'consented' end);
    perform app_private.experience_settle(c,who);
  elsif action='preview' then
    if m.uid is null or m.state<>'CONFIRMED' or jsonb_typeof(body->'enabled') is distinct from 'boolean'
      then raise exception '확정된 참가 정보의 공개 범위를 확인해 주세요.'; end if;
    enabled:=(body->>'enabled')::boolean;
    update app_private.experience_members set preview=enabled where cohort=cid and uid=who;
    if not enabled then
      delete from app_private.experience_choices x where (x.owner=who or x.peer=who)
        and (x.scope=cid or exists(select 1 from app_private.experience_sessions y where y.cohort=cid and y.id=x.scope));
    end if;
  elsif action='self_attendance' then
    if m.uid is null or m.state<>'CONFIRMED' or c.status='CANCELLED' or
      seen_at not between s.starts_at-interval '15 minutes' and s.ends_at+interval '1 hour'
      then raise exception '참석 요청 가능 시간과 참가 상태를 확인해 주세요.'; end if;
    insert into app_private.experience_attendance(session,uid,source,recorded_by) values(s.id,who,'SELF',who)
      on conflict(session,uid) do nothing;
  elsif action in ('before_choice','after_choice') then
    stage:=case when action='before_choice' then 'BEFORE' else 'AFTER' end;
    scope_id:=case when stage='BEFORE' then cid else s.id end;
    if jsonb_typeof(body->'enabled') is distinct from 'boolean' then raise exception '선택 값을 확인해 주세요.'; end if;
    enabled:=(body->>'enabled')::boolean;
    if enabled and not (case when stage='BEFORE' then c.kind='TRIAL' and c.status='RECRUITING'
      and c.closes_at>seen_at and app_private.experience_preview(cid,who,target_peer)
      else c.experiment='C' and app_private.experience_shared(s.id,who,target_peer) and exists(
        select 1 from app_private.experience_members where cohort=cid and uid=target_peer and preview) end)
      then raise exception '현재 선택할 수 있는 참가자가 아니에요.'; end if;
    if enabled then
      if (select count(*) from app_private.experience_choices where scope=scope_id and phase=stage and owner=who)>=8
        then raise exception '함께하고 싶은 사람은 최대 8명까지 고를 수 있어요.'; end if;
      insert into app_private.experience_choices values(scope_id,stage,who,target_peer) on conflict do nothing;
    else
      delete from app_private.experience_choices where (scope,phase,owner,experience_choices.peer)=(scope_id,stage,who,target_peer);
    end if;
    return jsonb_build_object('mutual',app_private.experience_mutual(scope_id,stage,who,target_peer)
      and (stage<>'BEFORE' or app_private.experience_preview(cid,who,target_peer) and app_private.experience_preview(cid,target_peer,who)));
  elsif action in ('preference','skip_preference','feedback') then
    if s.ends_at>seen_at or c.status='CANCELLED' or not exists(select 1 from app_private.experience_attendance
      where session=s.id and uid=who and source='HOST') then raise exception '진행자가 참석을 확인한 후에 응답해 주세요.'; end if;
    if action='skip_preference' then
      delete from app_private.experience_followup_preferences where session=s.id and uid=who;
      delete from app_private.experience_choices where scope=s.id and phase='AFTER' and owner=who;
    elsif action='feedback' then
      insert into app_private.experience_feedback values(s.id,who,(body->>'activityScore')::smallint,
        (body->>'groupScore')::smallint,(body->>'wouldReturnAlone')::boolean)
        on conflict(session,uid) do update set activity=excluded.activity,group_score=excluded.group_score,
          would_return_alone=excluded.would_return_alone;
    else
      if not exists(select 1 from app_private.intent_activities where id=body->>'activity' and active) or
        (choice_mode in ('PREFERRED','REQUIRED') and not exists(select 1 from app_private.experience_choices
          where scope=s.id and phase='AFTER' and owner=who and experience_choices.peer=target_peer
          and app_private.experience_shared(s.id,who,experience_choices.peer)))
        then raise exception '희망 활동과 실제 함께한 사람을 확인해 주세요.'; end if;
      insert into app_private.experience_followup_preferences values(s.id,who,body->>'activity',
        (body->>'from')::timestamptz,(body->>'to')::timestamptz,(body->>'budget')::int,
        body->>'style',choice_mode,target_peer) on conflict(session,uid) do update set activity=excluded.activity,
        available_from=excluded.available_from,available_to=excluded.available_to,budget=excluded.budget,
        style=excluded.style,mode=excluded.mode,partner=excluded.partner;
    end if;
    perform app_private.experience_record(cid,who,action);
    return app_private.experience_after(s.id,who);
  else
    raise exception '참여 요청을 확인해 주세요.';
  end if;
  return app_private.experience_detail(c,who,false);
end $$;

create function app_private.experience_revise(c app_private.experience_cohorts,actor_id uuid) returns void
language plpgsql set search_path='' as $$
declare m app_private.experience_members;
begin
  for m in select * from app_private.experience_members where cohort=c.id and state<>'CANCELLED'
  loop
    if app_private.experience_payment(c.id,m.uid)='COLLECTED' then
      perform app_private.experience_financial_event(c.id,m.uid,actor_id,'REFUND_PENDING');
    end if;
  end loop;
  update app_private.experience_members set state=case when c.kind='SEASON' then 'OFFERED' else 'WAITING_TERMS' end,
    agreed=null,hold_until=null,preview=false where cohort=c.id and state<>'CANCELLED';
  update app_private.experience_cohorts set version=version+1 where id=c.id;
end $$;

create function app_private.experience_operations(action text,body jsonb,who uuid) returns jsonb
language plpgsql set search_path='' as $$
declare cid uuid:=(body->>'id')::uuid; target uuid:=(body->>'user')::uuid; sid uuid:=(body->>'session')::uuid;
  c app_private.experience_cohorts; source_cohort app_private.experience_cohorts; p app_private.experience_programs;
  s app_private.experience_sessions; m app_private.experience_members; pref app_private.experience_followup_preferences;
  preferred uuid; roster uuid[]; first_at timestamptz; last_at timestamptz; total integer; ready_count integer;
  t timestamptz:=app_private.clock(); is_fixture boolean:=coalesce((body->>'fixture')::boolean,false);
begin
  if not app_private.is_admin(who) then raise exception '관리자 권한이 필요해요.'; end if;
  if action='ops_create' then
    if not exists(select 1 from app_private.intent_activities where id=body->>'activity' and active)
      or is_fixture is distinct from app_private.mock() then raise exception '활동 카탈로그와 운영 모드를 확인해 주세요.'; end if;
    if body->>'source' is not null then
      select * into source_cohort from app_private.experience_cohorts where id=(body->>'source')::uuid;
      if not found or source_cohort.kind<>'TRIAL' or source_cohort.status='CANCELLED'
        or not exists(select 1 from app_private.experience_programs p0 where p0.id=source_cohort.program and p0.fixture=is_fixture)
        or not exists(select 1 from app_private.experience_sessions where cohort=source_cohort.id and ends_at<=t) then
        raise exception '종료된 체험 일정을 선택해 주세요.';
      end if;
    end if;
    insert into app_private.experience_programs(activity,title,description,region,instructor,host,venue,difficulty,requirements,policy,safety,created_by,fixture)
      values(body->>'activity',btrim(body->>'title'),btrim(body->>'description'),btrim(body->>'region'),
        btrim(body->>'instructor'),btrim(body->>'host'),btrim(body->>'venue'),btrim(body->>'difficulty'),
        btrim(body->>'requirements'),btrim(body->>'policy'),btrim(body->>'safety'),who,is_fixture) returning * into p;
    insert into app_private.experience_cohorts(program,source,kind,price,minimum,capacity,opens_at,closes_at,payment_notice,experiment)
      values(p.id,source_cohort.id,case when source_cohort.id is null then 'TRIAL' else 'SEASON' end,
        (body->>'price')::int,(body->>'minimum')::int,(body->>'capacity')::int,(body->>'opensAt')::timestamptz,
        (body->>'closesAt')::timestamptz,coalesce(body->>'paymentNotice',''),
        case when source_cohort.id is not null then source_cohort.experiment else coalesce(body->>'experiment','C') end)
      returning * into c;
    perform app_private.experience_record(c.id,who,'created');
    return app_private.experience_dashboard(c,who);
  end if;

  select * into c from app_private.experience_cohorts where id=cid;
  if not found or c.version is distinct from (body->>'version')::int then raise exception '변경된 운영 내용을 새로 확인해 주세요.'; end if;
  select * into p from app_private.experience_programs where id=c.program;
  if p.fixture and not app_private.mock() then raise exception '운영 모드를 확인해 주세요.'; end if;
  select min(starts_at),max(ends_at),count(*) into first_at,last_at,total from app_private.experience_sessions where cohort=c.id;
  if action in ('ops_update','ops_session') then
    if c.status not in ('DRAFT','RECRUITING') or first_at<=t then raise exception '시작한 프로그램의 조건을 바꿀 수 없어요.'; end if;
    if action='ops_update' then
      if (body->>'capacity')::int<(select count(*) from app_private.experience_members where cohort=c.id and state<>'CANCELLED')
        then raise exception '현재 신청 인원보다 정원을 작게 설정할 수 없어요.'; end if;
      update app_private.experience_programs set title=btrim(body->>'title'),description=btrim(body->>'description'),
        instructor=btrim(body->>'instructor'),host=btrim(body->>'host'),region=btrim(body->>'region'),venue=btrim(body->>'venue'),
        difficulty=btrim(body->>'difficulty'),requirements=btrim(body->>'requirements'),policy=btrim(body->>'policy'),
        safety=btrim(body->>'safety'),version=version+1 where id=c.program;
      update app_private.experience_cohorts set price=(body->>'price')::int,minimum=(body->>'minimum')::int,
        capacity=(body->>'capacity')::int,payment_notice=coalesce(body->>'paymentNotice',''),
        opens_at=(body->>'opensAt')::timestamptz,closes_at=(body->>'closesAt')::timestamptz where id=c.id;
      if (body->>'closesAt')::timestamptz>first_at or (c.status='RECRUITING' and (body->>'closesAt')::timestamptz<=t)
        then raise exception '모집 마감은 활동 시작 전이어야 해요.'; end if;
    else
      if (body->>'startsAt')::timestamptz<greatest(c.closes_at,t) or
        (sid is null and total>=case when c.kind='TRIAL' then 1 else 12 end) or exists(
          select 1 from app_private.experience_sessions se where se.cohort=cid and se.id is distinct from sid
            and se.starts_at<(body->>'endsAt')::timestamptz and se.ends_at>(body->>'startsAt')::timestamptz)
        then raise exception '모집 마감 이후 겹치지 않는 일정을 입력해 주세요.'; end if;
      if sid is null then
        insert into app_private.experience_sessions(cohort,starts_at,ends_at,agenda)
          values(cid,(body->>'startsAt')::timestamptz,(body->>'endsAt')::timestamptz,btrim(body->>'agenda'));
      else
        update app_private.experience_sessions set starts_at=(body->>'startsAt')::timestamptz,
          ends_at=(body->>'endsAt')::timestamptz,agenda=btrim(body->>'agenda') where id=sid and cohort=cid;
        if not found then raise exception '수정할 일정을 확인해 주세요.'; end if;
      end if;
    end if;
    perform app_private.experience_revise(c,who);
  elsif action='ops_publish' then
    if c.status<>'DRAFT' or c.closes_at<=t or first_at is null or c.closes_at>first_at or (c.kind='SEASON' and total<2)
      then raise exception '모집 기간과 전체 일정을 확인해 주세요. 정기 반에는 일정이 2개 이상 필요해요.'; end if;
    update app_private.experience_cohorts set status='RECRUITING' where id=cid;
  elsif action='ops_close' then
    select count(*) into ready_count from app_private.experience_members where cohort=cid and state='CONFIRMED' and agreed=c.version;
    if c.status<>'RECRUITING' or ready_count<c.minimum then raise exception '최소 확정 인원을 확인해 주세요.'; end if;
    for target in select uid from app_private.experience_members where cohort=cid and state not in ('CONFIRMED','CANCELLED')
    loop
      perform app_private.experience_cancel_member(cid,target,who);
    end loop;
    update app_private.experience_cohorts set status='CLOSED' where id=cid;
  elsif action='ops_complete' then
    if c.status<>'CLOSED' or last_at>t then raise exception '마감된 프로그램의 마지막 일정이 끝나야 완료할 수 있어요.'; end if;
    update app_private.experience_cohorts set status='COMPLETED' where id=cid;
  elsif action='ops_cancel_cohort' then
    if c.status='COMPLETED' or exists(select 1 from app_private.experience_sessions ss
      join app_private.experience_attendance a on a.session=ss.id and a.source='HOST' where ss.cohort=cid)
      then raise exception '이미 진행한 프로그램은 전체 취소할 수 없어요.'; end if;
    update app_private.experience_cohorts set status='CANCELLED' where id=cid;
    for target in select uid from app_private.experience_members where cohort=cid and state<>'CANCELLED' loop
      perform app_private.experience_cancel_member(cid,target,who);
    end loop;
  elsif action='ops_expire' then
    for target in select uid from app_private.experience_members
      where cohort=cid and state='PAYMENT_PENDING' and hold_until<=t
    loop
      perform app_private.experience_cancel_member(cid,target,who);
      perform app_private.experience_record(cid,who,'hold_expired');
    end loop;
  elsif action='ops_announce' then
    update app_private.experience_cohorts set announcement=coalesce(btrim(body->>'announcement'),''),
      cost=coalesce((body->>'cost')::int,c.cost) where id=cid;
  elsif action='ops_offer' then
    if c.kind<>'SEASON' or c.status<>'RECRUITING' or c.closes_at<=t
      then raise exception '모집 중인 후속 반을 선택해 주세요.'; end if;
    select coalesce(array_agg(distinct x::uuid),'{}') into roster from jsonb_array_elements_text(body->'users') x;
    if cardinality(roster)=0 or (select count(*) from app_private.experience_members
      where cohort=cid and app_private.experience_state(experience_members)<>'EXPIRED'
        and state<>'CANCELLED' and not(uid=any(roster)))+cardinality(roster)>c.capacity
      then raise exception '제안할 인원과 반 정원을 확인해 주세요.'; end if;
    foreach target in array roster loop
      perform app_private.experience_check_seat(c,target);
      if exists(select 1 from unnest(roster) other where app_private.discovery_blocked(other,target)) then
        raise exception '이 구성으로 함께 배정하기 어려워요.';
      end if;
      select r.* into pref from app_private.experience_followup_preferences r join app_private.experience_sessions se on se.id=r.session
      join app_private.experience_attendance a on a.session=se.id and a.uid=r.uid and a.source='HOST'
      where se.cohort=c.source and r.uid=target and r.activity=p.activity and r.budget>=c.price
        and r.available_from<=first_at and r.available_to>=last_at;
      if not found then raise exception '희망 활동, 예산 또는 일정이 맞는 참석자만 제안할 수 있어요.'; end if;
      preferred:=null;
      if c.experiment='C' and pref.mode='REQUIRED' then
        preferred:=pref.partner;
        if not app_private.experience_mutual(pref.session,'AFTER',target,preferred) or not (preferred=any(roster) or exists(
          select 1 from app_private.experience_members where cohort=cid and uid=preferred and state<>'CANCELLED')) then
          raise exception '필수 공동 참여 조건을 충족하지 못했어요.';
        end if;
        if exists(select 1 from app_private.experience_followup_preferences rp where rp.session=pref.session and rp.uid=preferred
          and rp.mode='REQUIRED' and rp.partner<>target) then raise exception '필수 공동 참여 조건이 서로 맞지 않아요.'; end if;
      end if;
      insert into app_private.experience_members(cohort,uid,state,requires,experiment)
        values(cid,target,'OFFERED',preferred,c.experiment) on conflict(cohort,uid) do update
        set state='OFFERED',requires=excluded.requires where experience_members.state='CANCELLED'
          and app_private.experience_payment(cid,target)<>'REFUND_PENDING';
      if found then
        insert into public.notifications(user_id,title,body,path,created_at) values(target,'후속 반 제안','일정과 참가 조건을 확인해 주세요.',
          '/experiences/'||cid,t);
      end if;
    end loop;
  elsif action in ('ops_payment','ops_refund','ops_cancel_member','ops_attend','ops_unattend') then
    select * into m from app_private.experience_members where cohort=cid and uid=target;
    if not found then raise exception '신청한 참가자만 관리할 수 있어요.'; end if;
    if action='ops_payment' then
      if m.state='CONFIRMED' and app_private.experience_payment(cid,target)='COLLECTED' then
        return app_private.experience_dashboard(c,who);
      end if;
      if c.status<>'RECRUITING' or c.price<=0 or m.state<>'PAYMENT_PENDING'
        or m.agreed is distinct from c.version or m.hold_until<=t or c.closes_at<=t
        or (body->>'amount')::int is distinct from c.price
        then raise exception '현재 참가비와 결제 확인 기한을 확인해 주세요.'; end if;
      perform app_private.experience_check_seat(c,target);
      perform app_private.experience_financial_event(cid,target,who,'COLLECTED');
      perform app_private.experience_settle(c,target);
    elsif action='ops_refund' then
      if app_private.experience_payment(cid,target) not in ('REFUND_PENDING','REFUNDED')
        then raise exception '환불 대기 상태를 확인해 주세요.'; end if;
      perform app_private.experience_financial_event(cid,target,who,'REFUNDED');
    elsif action='ops_cancel_member' then
      if exists(select 1 from app_private.experience_attendance a join app_private.experience_sessions ss on ss.id=a.session
        where ss.cohort=cid and a.uid=target and a.source='HOST') then raise exception '실제 참석 기록을 먼저 확인해 주세요.'; end if;
      perform app_private.experience_cancel_member(cid,target,who);
    else
      select * into s from app_private.experience_sessions where id=sid and cohort=cid;
      if not found or c.status not in ('CLOSED','COMPLETED') or m.state<>'CONFIRMED' or m.agreed is distinct from c.version
        or t<s.starts_at-interval '15 minutes' then raise exception '모집을 마감한 프로그램의 확정 참가자와 참석 시간을 확인해 주세요.'; end if;
      if action='ops_attend' then
        insert into app_private.experience_attendance values(s.id,target,'HOST',who,now())
          on conflict(session,uid) do update set source='HOST',recorded_by=excluded.recorded_by,recorded_at=excluded.recorded_at
          where experience_attendance.source<>'HOST';
      else
        delete from app_private.experience_attendance where session=s.id and uid=target;
        delete from app_private.experience_feedback where session=s.id and uid=target;
        delete from app_private.experience_followup_preferences where session=s.id and (uid=target or partner=target);
        delete from app_private.experience_choices where scope=s.id and phase='AFTER' and (owner=target or peer=target);
        for m in select r.* from app_private.experience_members r join app_private.experience_cohorts sc on sc.id=r.cohort
          where sc.source=cid and r.state<>'CANCELLED' and (r.uid=target or r.requires=target)
          and not exists(select 1 from app_private.experience_sessions ss where ss.cohort=sc.id and ss.starts_at<=t)
        loop
          perform app_private.experience_cancel_member(m.cohort,m.uid,who);
        end loop;
      end if;
    end if;
  else
    raise exception '운영 작업을 확인해 주세요.';
  end if;
  perform app_private.experience_record(cid,who,action);
  select * into c from app_private.experience_cohorts where id=cid;
  return app_private.experience_dashboard(c,who);
end $$;

create function public.experience_command(action text,body jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare who uuid:=auth.uid();
begin
  if who is null or app_private.active(who) is distinct from true then raise exception '가입 및 인증을 완료해 주세요.'; end if;
  if action is null or length(action)>40 or length(body::text)>9000 or jsonb_typeof(body)<>'object'
    then raise exception '요청을 확인해 주세요.'; end if;
  perform app_private.lock_state();
  perform app_private.limit_action(who,'experience_command',75);
  if left(action,4)='ops_' then return app_private.experience_operations(action,body,who); end if;
  return app_private.experience_participation(action,body,who);
end $$;
revoke all on function public.experience_command(text,jsonb) from public,anon,authenticated;
grant execute on function public.experience_command(text,jsonb) to authenticated;
