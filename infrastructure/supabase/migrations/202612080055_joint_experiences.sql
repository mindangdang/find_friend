create table app_private.joint_experience_requests (
  id uuid primary key default gen_random_uuid(),
  cohort uuid not null references app_private.experience_cohorts,
  version int not null,
  sender uuid not null references public.profiles on delete cascade,
  recipient uuid not null references public.profiles on delete cascade,
  discovery_scope text not null,
  discovery_context uuid,
  mode text not null check(mode in ('PREFERRED','REQUIRED')),
  state text not null default 'PENDING' check(state in ('PENDING','ACCEPTED','DECLINED','WITHDRAWN')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  check(sender<>recipient)
);
create unique index joint_experience_pair on app_private.joint_experience_requests
  (cohort,version,least(sender,recipient),greatest(sender,recipient)) where state in ('PENDING','ACCEPTED');
create index joint_experience_recipient on app_private.joint_experience_requests(recipient,created_at desc);
create index joint_experience_sender on app_private.joint_experience_requests(sender,created_at desc);
alter table app_private.joint_experience_requests enable row level security;
revoke all on app_private.joint_experience_requests from public,anon,authenticated;

create function app_private.joint_required_consent(cid uuid, revision int, a uuid,b uuid) returns boolean
language sql stable set search_path='' as $$
  select exists(select 1 from app_private.joint_experience_requests
    where cohort=cid and version=revision and mode='REQUIRED' and state='ACCEPTED'
      and least(sender,recipient)=least(a,b) and greatest(sender,recipient)=greatest(a,b))
$$;

create function app_private.joint_program_open(c app_private.experience_cohorts) returns boolean
language sql stable set search_path='' as $$
  select app_private.experience_public(c) and c.status='RECRUITING' and c.closes_at>app_private.clock()
    and app_private.v82_admission(c) not in ('AFTER_TRIAL','INVITE')
    and exists(select 1 from app_private.experience_sessions s where s.cohort=c.id)
    and not exists(select 1 from app_private.experience_sessions s where s.cohort=c.id and s.starts_at<=app_private.clock())
$$;

create function app_private.joint_open_seats(c app_private.experience_cohorts) returns bigint
language sql stable set search_path='' as $$
  select c.capacity-count(*) from app_private.experience_members m where m.cohort=c.id
    and app_private.experience_state(m) in ('CONFIRMED','WAITING_TERMS','PAYMENT_PENDING','OFFERED')
$$;

create function app_private.joint_program_recommendations(who uuid, peer uuid, body jsonb) returns jsonb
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
    from candidates t cross join criteria f
    join app_private.intent_activities a on a.id=t.activity and a.active
    cross join lateral (
      select bool_or(u.user_id=who) me,bool_or(u.user_id=peer) them
      from public.user_interests u join public.interests i on i.id=u.interest_id
      where u.user_id in (who,peer) and (i.id=t.activity or i.label=a.label or exists(
        select 1 from app_private.intent_activity_aliases x where x.activity_id=a.id and x.label=i.label and x.active and x.listed))
    ) pref
    where app_private.joint_program_open(t.c) and app_private.joint_open_seats(t.c)>=2
      and not exists(select 1 from app_private.experience_sessions s where s.cohort=t.id
        and app_private.v7_conflict(who,s.starts_at,s.ends_at,t.id))
      and not exists(select 1 from app_private.experience_members m where m.cohort=t.id and m.uid=who
        and app_private.experience_state(m) in ('CONFIRMED','WAITING_TERMS','PAYMENT_PENDING','APPROVAL_PENDING','OFFERED'))
  ), ranked as (
    select *, .40*(case when my_interest and peer_interest then 1 when my_interest or peer_interest then .25 else 0 end)
      +constraint_score score from eligible order by score desc,starts_at,id limit 12
  )
  select coalesce(jsonb_agg(jsonb_build_object('program',app_private.experience_card(c),'venue',venue,'version',(c).version,
    'reason',case when my_interest and peer_interest then '공통 관심사와 맞는 프로그램이에요.' else '현재 두 자리가 있는 공개 프로그램이에요.' end)
    order by score desc,starts_at,id),'[]') from ranked
$$;

create function app_private.joint_request_view(r app_private.joint_experience_requests,who uuid) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('id',r.id,'cohort',c.id,'title',p.title,'version',r.version,'price',c.price,
    'mode',r.mode,'incoming',r.recipient=who,'peer',other.nickname,
    'state',case
      when r.state in ('DECLINED','WITHDRAWN') then r.state
      when c.version<>r.version or c.status in ('DRAFT','CANCELLED') then 'UNAVAILABLE'
      when r.state='PENDING' and (r.expires_at<=app_private.clock() or not app_private.joint_program_open(c)) then 'UNAVAILABLE'
      when r.state='ACCEPTED' and self.state='CONFIRMED' and other_member.state='CONFIRMED' then 'CONFIRMED'
      when r.state='ACCEPTED' and (app_private.experience_state(self) in ('REJECTED','CANCELLED','EXPIRED')
        or app_private.experience_state(other_member) in ('REJECTED','CANCELLED','EXPIRED')) then 'UNAVAILABLE'
      else r.state end)
  from app_private.experience_cohorts c join app_private.experience_programs p on p.id=c.program
  join public.profiles other on other.user_id=case when r.sender=who then r.recipient else r.sender end
  left join app_private.experience_members self on self.cohort=c.id and self.uid=who
  left join app_private.experience_members other_member on other_member.cohort=c.id and other_member.uid=other.user_id
  where c.id=r.cohort and app_private.v82_partner_public(p.partner) and (not p.fixture or app_private.mock())
    and app_private.experience_pair(r.sender,r.recipient)
$$;

create function public.joint_experience(action text,body jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare who uuid:=auth.uid(); peer uuid:=(body->>'peer')::uuid; cid uuid:=(body->>'cohort')::uuid;
  sid uuid:=(body->>'scopeId')::uuid; request_id uuid:=(body->>'id')::uuid;
  revision int:=(body->>'version')::int; scope_name text:=coalesce(body->>'scope','global');
  choice text:=body->>'mode'; c app_private.experience_cohorts; r app_private.joint_experience_requests;
  participant uuid; application jsonb;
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
    if not coalesce(app_private.joint_program_open(c),false) or c.version is distinct from revision
      or app_private.joint_open_seats(c)<2 or choice not in ('PREFERRED','REQUIRED') or choice is null
      or not coalesce(app_private.v82_people_scope(who,peer,
        case when scope_name='saved' then 'global' else scope_name end,sid),false) then
      raise exception '모집 상태와 프로그램 조건을 다시 확인해 주세요.'; end if;
    update app_private.joint_experience_requests set state='WITHDRAWN'
      where cohort=cid and version=revision and state='PENDING' and expires_at<=app_private.clock()
        and least(sender,recipient)=least(who,peer) and greatest(sender,recipient)=greatest(who,peer);
    insert into app_private.joint_experience_requests(cohort,version,sender,recipient,discovery_scope,discovery_context,mode,expires_at)
      values(cid,revision,who,peer,case when scope_name='saved' then 'global' else scope_name end,sid,choice,least(c.closes_at,app_private.clock()+interval '48 hours'))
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
      or not app_private.joint_program_open(c) or app_private.joint_open_seats(c)<2
      or not coalesce(app_private.v82_people_scope(r.sender,r.recipient,r.discovery_scope,r.discovery_context),false) then
      raise exception '제안이 만료됐거나 두 자리가 없어요. 개별 신청이나 다른 프로그램을 확인해 주세요.'; end if;
    if exists(select 1 from app_private.experience_members m where m.cohort=c.id
        and m.uid in (r.sender,r.recipient) and (app_private.experience_state(m)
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
    perform app_private.experience_participation('apply',application,r.recipient);
  elsif action='decline' and r.recipient=who and r.state='PENDING' then
    update app_private.joint_experience_requests set state='DECLINED' where id=r.id returning * into r;
  elsif action='withdraw' and r.state in ('PENDING','ACCEPTED') then
    if r.state='ACCEPTED' and c.version=r.version and exists(select 1 from app_private.experience_members
      where cohort=c.id and uid=who and agreed=r.version and state not in ('CANCELLED','REJECTED')) then
      perform app_private.experience_participation('cancel',jsonb_build_object('id',c.id),who);
    end if;
    update app_private.joint_experience_requests set state='WITHDRAWN' where id=r.id returning * into r;
  else
    raise exception '공동 참여 제안 상태를 다시 확인해 주세요.';
  end if;
  return app_private.joint_request_view(r,who);
end $$;
revoke all on function public.joint_experience(text,jsonb) from public,anon,authenticated;
grant execute on function public.joint_experience(text,jsonb) to authenticated;

-- Extend the existing confirmation gate while retaining the verified follow-up condition.
create or replace function app_private.experience_settle(c app_private.experience_cohorts,who uuid) returns void
language plpgsql set search_path='' as $$
declare m app_private.experience_members; r app_private.experience_members; target uuid;
begin
  select * into m from app_private.experience_members where cohort=c.id and uid=who;
  if m.agreed is distinct from c.version or m.state not in ('WAITING_TERMS','PAYMENT_PENDING')
    or (c.price>0 and (app_private.experience_payment(c.id,who)<>'COLLECTED' or m.hold_until<=app_private.clock()))
    then return; end if;
  if m.requires is not null then
    select * into r from app_private.experience_members where cohort=c.id and uid=m.requires;
    if not app_private.experience_pair(who,r.uid) or not (
      app_private.joint_required_consent(c.id,c.version,who,r.uid) or exists(
      select 1 from app_private.experience_sessions ss where ss.cohort=c.source
        and app_private.experience_shared(ss.id,who,r.uid)
        and app_private.experience_mutual(ss.id,'AFTER',who,r.uid))) then raise exception '공동 참여 조건을 다시 확인해 주세요.'; end if;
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

-- A rejected required companion releases both holds through the existing cancellation/refund path.
create function app_private.joint_release_after_rejection() returns trigger
language plpgsql set search_path='' as $$
begin
  if old.requires is not null and app_private.joint_required_consent(new.cohort,old.agreed,new.uid,old.requires) then
    if new.state='REJECTED' then
      perform app_private.experience_cancel_member(new.cohort,old.requires,new.uid);
    end if;
    update app_private.experience_members set requires=null where (cohort,uid)=(new.cohort,new.uid);
  end if;
  return null;
end $$;
create trigger joint_release after update of state on app_private.experience_members
  for each row when (new.state in ('REJECTED','CANCELLED') and old.state is distinct from new.state)
  execute function app_private.joint_release_after_rejection();
