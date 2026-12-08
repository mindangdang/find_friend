-- A visitor can invite a confirmed, publicly opted-in participant to share one activity.
-- The confirmed person's registration, payment and consent stay independent.
alter table app_private.joint_experience_requests add column recipient_registered boolean not null default false;
alter table app_private.joint_experience_requests add check(not recipient_registered or mode='PREFERRED');

create function app_private.activity_joint_recipient(c app_private.experience_cohorts, who uuid, peer uuid, place text, cid uuid)
returns boolean language sql stable set search_path='' as $$
  select coalesce(place='program' and c.id=cid and app_private.activity_person_visible(who,peer,place,cid)
    and exists(select 1 from app_private.experience_members m
      where m.cohort=c.id and m.uid=peer and m.state='CONFIRMED' and m.agreed=c.version),false)
$$;

create or replace function app_private.joint_program_recommendations(who uuid, peer uuid, body jsonb) returns jsonb
language sql stable set search_path='' as $$
  with criteria as (
    select (body->>'budget')::int budget, (body->>'from')::timestamptz earliest, (body->>'to')::timestamptz latest,
      nullif(app_private.intent_normalize(coalesce(body->>'region','')),'') region
  ), candidates as materialized (
    select c.id, c, p.venue, p.region, p.activity, p.title, p.id as program_id
    from app_private.experience_cohorts c join app_private.experience_programs p on p.id=c.program cross join criteria f
    where (body->>'cohort' is null or c.id=(body->>'cohort')::uuid)
      and c.source is null and c.status='RECRUITING' and c.opens_at<=app_private.clock() and c.closes_at>app_private.clock()
      and (body->>'activity' is null or body->>'activity'=p.activity)
      and (f.budget is null or c.price<=f.budget)
      and (f.region is null or app_private.intent_normalize(p.region)=f.region)
      and not exists(select 1 from app_private.experience_sessions s where s.cohort=c.id
        and ((f.earliest is not null and s.starts_at<f.earliest) or (f.latest is not null and s.ends_at>f.latest)))
    order by c.closes_at,c.id limit 250
  ), eligible as materialized (
    select t.*, (select min(s.starts_at) from app_private.experience_sessions s where s.cohort=t.id) starts_at,
      coalesce(pref.me,false) my_interest, coalesce(pref.them,false) peer_interest,
      (.25*case when f.earliest is not null and f.latest is not null then 1 else 0.5 end
        +.20*case when f.region is not null then 1 else 0.5 end
        +.15*case when (t.c).price=0 or f.budget is not null then 1 else 0.5 end) / 2 constraint_score
      , current_recipient.confirmed recipient_registered
    from candidates t cross join criteria f
    cross join lateral (select app_private.activity_joint_recipient(t.c,who,peer,
      body->>'scope',(body->>'scopeId')::uuid) confirmed) current_recipient
    join app_private.intent_activities a on a.id=t.activity and a.active
    cross join lateral (
      select bool_or(u.user_id=who) me,bool_or(u.user_id=peer) them
      from public.user_interests u join public.interests i on i.id=u.interest_id
      where u.user_id in (who,peer) and (i.id=t.activity or i.label=a.label or exists(
        select 1 from app_private.intent_activity_aliases x where x.activity_id=a.id and x.label=i.label and x.active and x.listed))
    ) pref
    where app_private.joint_program_open(t.c) and app_private.joint_open_seats(t.c)>=(case when current_recipient.confirmed then 1 else 2 end)
      and not exists(select 1 from app_private.experience_sessions s where s.cohort=t.id
        and app_private.v7_conflict(who,s.starts_at,s.ends_at,t.id))
      and not exists(select 1 from app_private.experience_members m where m.cohort=t.id
        and (m.uid=who or (m.uid=peer and not current_recipient.confirmed))
        and app_private.experience_state(m) in ('CONFIRMED','WAITING_TERMS','PAYMENT_PENDING','APPROVAL_PENDING','OFFERED'))
  ), ranked as (
    select *, constraint_score + .6*least(.40*my_interest::int,.40*peer_interest::int)
      + .4*(.40*my_interest::int+.40*peer_interest::int)/2 score
    from eligible order by score desc,starts_at,id limit 12
  )
  select coalesce(jsonb_agg(jsonb_build_object('program',app_private.experience_card(c),'venue',venue,'version',(c).version,
    'recipientRegistered',recipient_registered,
    'reason',case when recipient_registered then '상대는 이 일정의 참가를 이미 확정했어요.' when my_interest and peer_interest then '공통 관심사와 맞는 프로그램이에요.' else '현재 두 자리가 있는 공개 프로그램이에요. 상대와 일정 및 비용을 확인해 주세요.' end)
    order by score desc,starts_at,id),'[]') from ranked
$$;

create or replace function public.joint_experience(action text,body jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare who uuid:=auth.uid(); peer uuid:=(body->>'peer')::uuid; cid uuid:=(body->>'cohort')::uuid;
  sid uuid:=(body->>'scopeId')::uuid; request_id uuid:=(body->>'id')::uuid;
  revision int:=(body->>'version')::int; scope_name text:=coalesce(body->>'scope','global');
  choice text:=body->>'mode'; c app_private.experience_cohorts; r app_private.joint_experience_requests;
  participant uuid; application jsonb; recipient_registered boolean;
begin
  if not coalesce(app_private.active(who),false) then raise exception '가입 및 인증을 완료해 주세요.'; end if;
  if jsonb_typeof(body) is distinct from 'object' or length(body::text)>2400 then raise exception '공동 참여 조건을 확인해 주세요.'; end if;
  if action='list' then
    return coalesce((select jsonb_agg(item order by created_at desc) from (
      select app_private.joint_request_view(x,who) item, x.created_at from app_private.joint_experience_requests x
      where who in (x.sender,x.recipient) and (cid is null or x.cohort=cid)
      order by x.created_at desc limit 50
    ) results where item is not null),'[]');
  end if;
  if action in ('recommend','request') then
    if not coalesce(app_private.v82_people_scope(who,peer,
        case when scope_name='saved' then 'global' else scope_name end,sid),false) then raise exception '함께할 수 있는 상대를 확인해 주세요.'; end if;
    if scope_name in ('program','community') and not app_private.ages_compatible(who,peer) then
      raise exception '함께할 수 있는 상대를 확인해 주세요.'; end if;
    if action='recommend' then
      perform app_private.limit_action(who,'joint_recommend',45);
      if (body->>'budget')::int not between 0 and 10000000 or
        (body->>'from')::timestamptz>(body->>'to')::timestamptz then raise exception '일정과 예산을 확인해 주세요.'; end if;
      return app_private.joint_program_recommendations(who,peer,body);
    end if;
  end if;
  perform app_private.lock_state();
  perform app_private.limit_action(who,'joint_command',35);
  if action='request' then
    select * into c from app_private.experience_cohorts where id=cid;
    recipient_registered:=app_private.activity_joint_recipient(c,who,peer,scope_name,sid);
    if not coalesce(app_private.joint_program_open(c),false) or c.version is distinct from revision
      or (recipient_registered and choice is distinct from 'PREFERRED')
      or app_private.joint_open_seats(c)<(case when recipient_registered then 1 else 2 end) or choice not in ('PREFERRED','REQUIRED') or choice is null
      or not coalesce(app_private.v82_people_scope(who,peer,
        case when scope_name='saved' then 'global' else scope_name end,sid),false) then
      raise exception '모집 상태와 프로그램 조건을 다시 확인해 주세요.'; end if;
    if exists(select 1 from app_private.experience_members m where m.cohort=cid
      and (m.uid=who or (m.uid=peer and not recipient_registered))
      and app_private.experience_state(m) in ('CONFIRMED','WAITING_TERMS','PAYMENT_PENDING','APPROVAL_PENDING','OFFERED')) then
      raise exception '기존 참가 신청을 먼저 확인해 주세요.'; end if;
    if recipient_registered and exists(select 1 from app_private.joint_experience_requests original
      where original.cohort=cid and original.recipient_registered
        and least(original.sender,original.recipient)=least(who,peer)
        and greatest(original.sender,original.recipient)=greatest(who,peer)) then
      raise exception '이미 이 참가자에게 공동 참여를 제안했어요. 개별 신청을 확인해 주세요.'; end if;
    if exists(select 1 from app_private.experience_sessions s where s.cohort=cid
      and app_private.v7_conflict(who,s.starts_at,s.ends_at,cid)) then
      raise exception '기존 일정과 겹치는 시간을 확인해 주세요.'; end if;
    update app_private.joint_experience_requests set state='WITHDRAWN'
      where cohort=cid and version=revision and state='PENDING' and expires_at<=app_private.clock()
        and least(sender,recipient)=least(who,peer) and greatest(sender,recipient)=greatest(who,peer);
    insert into app_private.joint_experience_requests(cohort,version,sender,recipient,discovery_scope,discovery_context,mode,expires_at,recipient_registered)
      values(cid,revision,who,peer,case when scope_name='saved' then 'global' else scope_name end,sid,choice,least(c.closes_at,app_private.clock()+interval '48 hours'),recipient_registered)
      on conflict do nothing returning * into r;
    if r.id is null then raise exception '이미 보낸 공동 참여 제안을 확인해 주세요.'; end if;
    perform app_private.notice(peer,'공동 참여 제안','프로그램의 일정과 비용을 확인하고 응답해 주세요.','/joint-requests');
    return app_private.joint_request_view(r,who);
  end if;
  select * into r from app_private.joint_experience_requests where id=request_id and who in (sender,recipient);
  if not found or app_private.joint_request_view(r,who) is null then raise exception '공동 참여 제안을 확인해 주세요.'; end if;
  select * into c from app_private.experience_cohorts where id=r.cohort;
  if action='accept' and r.recipient=who then
    if r.state='ACCEPTED' then return app_private.joint_request_view(r,who); end if;
    if r.state<>'PENDING' or r.expires_at<=app_private.clock() or r.version<>c.version
      or not app_private.joint_program_open(c)
      or app_private.joint_open_seats(c)<(case when r.recipient_registered then 1 else 2 end)
      or (r.recipient_registered and not app_private.activity_joint_recipient(c,r.sender,r.recipient,r.discovery_scope,r.discovery_context))
      or (r.discovery_scope in ('program','community') and not app_private.ages_compatible(r.sender,r.recipient))
      or not coalesce(app_private.v82_people_scope(r.sender,r.recipient,r.discovery_scope,r.discovery_context),false) then
      raise exception '제안이 만료됐거나 두 자리가 없어요. 개별 신청이나 다른 프로그램을 확인해 주세요.'; end if;
    if exists(select 1 from app_private.experience_members m where m.cohort=c.id
        and (m.uid=r.sender or (m.uid=r.recipient and not r.recipient_registered)) and (app_private.experience_state(m)
          in ('OFFERED','WAITING_TERMS','APPROVAL_PENDING','PAYMENT_PENDING','CONFIRMED')
          or app_private.experience_payment(c.id,m.uid) in ('COLLECTED','REFUND_PENDING'))) then
      raise exception '기존 참가 신청 또는 환불 상태를 먼저 확인해 주세요.'; end if;
    update app_private.joint_experience_requests set state='ACCEPTED' where id=r.id returning * into r;
    if r.mode='REQUIRED' then
      foreach participant in array array[r.sender,r.recipient] loop
        insert into app_private.experience_members(cohort,uid,state,requires,experiment)
          values(c.id,participant,'CANCELLED',case when participant=r.sender then r.recipient else r.sender end,c.experiment)
          on conflict(cohort,uid) do update set state='CANCELLED',agreed=null,hold_until=null,preview=false,requires=excluded.requires;
      end loop;
    end if;
    application:=jsonb_build_object('id',c.id,'version',r.version);
    perform app_private.experience_participation('apply',application,r.sender);
    if not r.recipient_registered then perform app_private.experience_participation('apply',application,r.recipient); end if;
  elsif action='decline' and r.recipient=who and r.state='PENDING' then
    update app_private.joint_experience_requests set state='DECLINED' where id=r.id returning * into r;
  elsif action='withdraw' and r.state in ('PENDING','ACCEPTED') then
    if r.state='ACCEPTED' and (not r.recipient_registered or who=r.sender) and c.version=r.version and exists(select 1 from app_private.experience_members
      where cohort=c.id and uid=who and agreed=r.version and state not in ('CANCELLED','REJECTED')) then
      perform app_private.experience_participation('cancel',jsonb_build_object('id',c.id),who);
    end if;
    update app_private.joint_experience_requests set state='WITHDRAWN' where id=r.id returning * into r;
  else
    raise exception '공동 참여 제안 상태를 다시 확인해 주세요.';
  end if;
  return app_private.joint_request_view(r,who);
end $$;
