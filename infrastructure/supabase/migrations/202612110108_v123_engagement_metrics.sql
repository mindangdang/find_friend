-- Record explicit observations alongside existing authoritative transactions.
create function app_private.social_engagement_source(candidate text) returns text
language sql immutable set search_path='' as $$
  select case when candidate in ('home','group_member','group_chat','private_chat','friend_list','activity_detail','activity_completed')
    then candidate else 'unknown' end
$$;

create table app_private.social_engagement_observations (
  viewer uuid references public.profiles on delete cascade,
  day date not null,
  event text check(event in ('interest_composer_opened','joint_composer_opened','post_activity_action_selected')),
  source text check(source=app_private.social_engagement_source(source)),
  detail text check(detail in ('none','person','activity','interest','joint','next')),
  fixture boolean not null,
  observed_at timestamptz not null,
  primary key(viewer,day,event,source,detail,fixture)
);
alter table app_private.social_engagement_observations enable row level security;
revoke all on app_private.social_engagement_observations from public,anon,authenticated;

alter table app_private.activity_introductions
  add column engagement_source text not null default 'unknown' check(engagement_source=app_private.social_engagement_source(engagement_source)),
  add column engagement_seen_at timestamptz,
  add column engagement_accepted_at timestamptz;
alter table app_private.joint_experience_requests
  add column engagement_source text not null default 'unknown' check(engagement_source=app_private.social_engagement_source(engagement_source)),
  add column engagement_entry text not null default 'unknown' check(engagement_entry in ('person','activity','unknown')),
  add column engagement_accepted_at timestamptz;

create function app_private.social_engagement_request_metadata() returns trigger
language plpgsql set search_path='' as $$
begin
  if new.state='ACCEPTED' and old.state is distinct from new.state then
    new.engagement_accepted_at:=coalesce(old.engagement_accepted_at,app_private.clock());
  end if;
  return new;
end $$;
create trigger social_engagement_intro_metadata before update of state on app_private.activity_introductions
  for each row execute function app_private.social_engagement_request_metadata();
create trigger social_engagement_joint_metadata before update of state on app_private.joint_experience_requests
  for each row execute function app_private.social_engagement_request_metadata();

alter function public.activity_connections(text,jsonb) set schema app_private;
alter function public.friend_points(text,jsonb) set schema app_private;
alter function public.joint_experience(text,jsonb) set schema app_private;
alter function app_private.activity_connections(text,jsonb) rename to activity_connections_before_engagement_metrics;
alter function app_private.friend_points(text,jsonb) rename to friend_points_before_engagement_metrics;
alter function app_private.joint_experience(text,jsonb) rename to joint_experience_before_engagement_metrics;

-- Keep source attribution in the same transaction as the existing, authorized command.
create function app_private.social_engagement_interest(action text,body jsonb,paid boolean) returns jsonb
language plpgsql set search_path='' as $$
declare who uuid:=auth.uid(); peer uuid:=(body->>'peer')::uuid; result jsonb; prior boolean;
begin
  if not coalesce(app_private.active(who),false) then raise exception '가입 및 인증을 완료해 주세요.'; end if;
  perform app_private.lock_state();
  select exists(select 1 from app_private.activity_introductions i
    where least(i.sender,i.recipient)=least(who,peer) and greatest(i.sender,i.recipient)=greatest(who,peer)) into prior;
  result:=case when paid then app_private.friend_points_before_engagement_metrics(action,body)
    else app_private.activity_connections_before_engagement_metrics(action,body) end;
  if not prior then
    update app_private.activity_introductions i set engagement_source=app_private.social_engagement_source($2->>'source')
      where i.sender=who and i.recipient=peer;
  end if;
  return result;
end $$;

create function public.activity_connections(action text, body jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  if action='introduce' then return app_private.social_engagement_interest(action,body,false); end if;
  return app_private.activity_connections_before_engagement_metrics(action,body);
end $$;
create function public.friend_points(action text, body jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  if action='interest' then return app_private.social_engagement_interest(action,body,true); end if;
  return app_private.friend_points_before_engagement_metrics(action,body);
end $$;
create function public.joint_experience(action text, body jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
  result:=app_private.joint_experience_before_engagement_metrics(action,body);
  if action='request' and result->>'id' is not null then
    update app_private.joint_experience_requests j set engagement_source=app_private.social_engagement_source(body->>'source'),
      engagement_entry=case when body->>'entry' in ('person','activity') then body->>'entry' else 'unknown' end
      where j.id=(result->>'id')::uuid and j.sender=auth.uid();
  end if;
  return result;
end $$;

alter function public.product_observation(text,jsonb) set schema app_private;
alter function app_private.product_observation(text,jsonb) rename to product_observation_before_engagement_metrics;
create function public.product_observation(action text, body jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare who uuid:=auth.uid(); t timestamptz:=app_private.clock(); source text; detail text;
begin
  if action in ('search','detail') then return app_private.product_observation_before_engagement_metrics(action,body); end if;
  if not coalesce(app_private.active(who),false) or jsonb_typeof(body) is distinct from 'object'
    or length(body::text)>320 then return 'false'; end if;
  if action='interest_received' then
    if coalesce(body->>'id','') !~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$' then return 'false'; end if;
    update app_private.activity_introductions i set engagement_seen_at=t
      where i.id=($2->>'id')::uuid and i.recipient=who and i.engagement_seen_at is null
        and app_private.activity_introduction_readable(i,who);
    return 'true';
  end if;
  if action not in ('interest_composer_opened','joint_composer_opened','post_activity_action_selected') then return 'false'; end if;
  source:=app_private.social_engagement_source(body->>'source');
  detail:=case
    when action='joint_composer_opened' and body->>'entry' in ('person','activity') then body->>'entry'
    when action='post_activity_action_selected' and source='activity_completed' and body->>'choice' in ('interest','joint','next') then body->>'choice'
    when action='interest_composer_opened' then 'none' end;
  if source='unknown' or detail is null then return 'false'; end if;
  if action='post_activity_action_selected' then
    if coalesce(body->>'id','') !~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$' then return 'false'; end if;
    if not exists(select 1 from app_private.friend_group_engagement e
      join app_private.v7_proposals p on p.id=e.established_activity and p.ends_at<=t
      join app_private.v7_participants m on m.proposal_id=p.id and m.user_id=who
      where p.id=(body->>'id')::uuid
        and (m.checked_at is not null or (case when app_private.mock() then app_private.friend_commitment_view(who,p)
          else app_private.v12_activity_payment(who,p) end)->>'attendance'='OPERATOR')) then return 'false'; end if;
  end if;
  insert into app_private.social_engagement_observations values(who,(t at time zone 'Asia/Seoul')::date,action,source,detail,app_private.mock(),t)
    on conflict do nothing;
  return 'true';
end $$;

revoke all on function app_private.social_engagement_source(text),app_private.social_engagement_request_metadata(),
  app_private.social_engagement_interest(text,jsonb,boolean),
  app_private.activity_connections_before_engagement_metrics(text,jsonb),app_private.friend_points_before_engagement_metrics(text,jsonb),
  app_private.joint_experience_before_engagement_metrics(text,jsonb),app_private.product_observation_before_engagement_metrics(text,jsonb),
  public.activity_connections(text,jsonb),public.friend_points(text,jsonb),public.joint_experience(text,jsonb),public.product_observation(text,jsonb)
  from public,anon,authenticated;
grant execute on function public.activity_connections(text,jsonb),public.friend_points(text,jsonb),public.joint_experience(text,jsonb) to authenticated;
grant execute on function public.product_observation(text,jsonb) to anon,authenticated;

create function app_private.v123_engagement_pilot(roster uuid[],window_start timestamptz,window_end timestamptz)
returns jsonb language plpgsql stable set search_path='' as $$
declare result jsonb;
begin
  if app_private.mock() or (select environment from app_private.runtime)<>'production' then return '{}'::jsonb; end if;
  if coalesce(cardinality(roster),0) not between 1 and 24 or window_start is null or window_end is null
    or window_end<window_start or window_end>app_private.clock() then
    raise exception '동의한 파일럿 참가자와 유효한 관찰 기간을 확인해 주세요.';
  end if;
  with people as materialized (
    select distinct p.uid from app_private.v12_pilot_members p where p.uid=any(roster) and p.approved
      and exists(select 1 from public.identity_verifications i where i.user_id=p.uid and i.provider='portone_v2'
        and i.verified_at<=window_end)
      and exists(select 1 from app_private.v12_policy_acceptances a where a.uid=p.uid and a.accepted_at<=window_end)
      and not exists(select 1 from public.identity_verifications i where i.user_id=p.uid and i.provider='mock')
      and not exists(select 1 from public.face_verifications f where f.user_id=p.uid and f.provider='mock')
  ), rooms as materialized (
    select e.* from app_private.friend_group_engagement e where e.activated_at between window_start and window_end
      and (select count(distinct m.user_id) from public.group_members m where m.group_id=e.room and m.joined_at<=e.activated_at)=4
      and not exists(select 1 from public.group_members m where m.group_id=e.room and m.joined_at<=e.activated_at
        and m.user_id not in (select uid from people))
  ), talk as materialized (
    select m.id,m.group_id,m.author,m.reply_id,m.created_at from public.messages m join rooms e on e.room=m.group_id
    where m.kind='TEXT' and m.created_at between e.activated_at and window_end
      and m.author in (select uid from people)
  ), room_timeline as materialized (
    select r.*, (select min(m.created_at) from talk m where m.group_id=r.room) first_message,
      (select count(distinct m.author) from talk m where m.group_id=r.room and m.created_at<=r.activated_at+interval '24 hours') authors_day,
      exists(select 1 from app_private.friend_points f where f.room=r.room and f.reason='exchange'
        and f.owner in (select uid from people) and f.created_at between r.activated_at and window_end) reciprocal,
      (select min(l.created_at) from public.audit_logs l where l.entity=r.room
        and l.event='friend_engagement_agreed' and l.created_at between r.activated_at and window_end) first_agreement,
      (select count(distinct l.actor) from public.audit_logs l where l.entity=r.room and l.event='friend_group_intro_complete'
        and l.created_at between r.activated_at and least(window_end,r.activated_at+interval '6 hours')) introductions
    from rooms r
  ), intake as (
    select event,source,detail,count(*) samples from app_private.social_engagement_observations v
    where not v.fixture and v.viewer in (select uid from people) and v.observed_at between window_start and window_end
    group by event,source,detail
  ), interests as (
    select i.* from app_private.activity_introductions i where i.created_at between window_start and window_end
      and i.sender in (select uid from people) and i.recipient in (select uid from people)
  ), interest_funnel as (
    select i.engagement_source source,count(*) sent,
      count(*) filter(where i.engagement_seen_at<=window_end) received,
      count(*) filter(where i.engagement_accepted_at<=window_end) accepted,
      count(*) filter(where i.state='PENDING' and i.created_at>window_end-interval '48 hours') recent_pending,
      count(*) filter(where i.state='DECLINED') declined,
      count(*) filter(where exists(select 1 from app_private.activity_conversation_posts p
        where p.scope='private' and p.context_id=i.id and p.created_at<=window_end)) private_chat
    from interests i group by i.engagement_source
  ), joint as (
    select j.* from app_private.joint_experience_requests j
    join app_private.experience_cohorts c on c.id=j.cohort join app_private.experience_programs p on p.id=c.program and not p.fixture
    where j.created_at between window_start and window_end
      and j.sender in (select uid from people) and j.recipient in (select uid from people)
  ), joint_funnel as (
    select j.engagement_source source,j.engagement_entry entry,count(*) sent,
      count(*) filter(where j.engagement_accepted_at<=window_end) accepted,
      count(*) filter(where j.engagement_accepted_at<=window_end and exists(
        select 1 from app_private.experience_members x join app_private.experience_members y
          on y.cohort=x.cohort and y.uid=j.recipient and y.state='CONFIRMED' and y.agreed=j.version
        where x.cohort=j.cohort and x.uid=j.sender and x.state='CONFIRMED' and x.agreed=j.version)) both_confirmed,
      count(*) filter(where j.engagement_accepted_at<=window_end and exists(
        select 1 from app_private.experience_sessions s join app_private.experience_attendance x
          on x.session=s.id and x.uid=j.sender and x.source='HOST' and x.recorded_at<=window_end
        join app_private.experience_attendance y on y.session=s.id and y.uid=j.recipient and y.source='HOST' and y.recorded_at<=window_end
        where s.cohort=j.cohort and s.ends_at between j.engagement_accepted_at and window_end)) both_attended
    from joint j group by j.engagement_source,j.engagement_entry
  ), prompt_views as (
    select v.* from app_private.friend_conversation_prompt_views v
    join app_private.friend_conversation_prompts p on p.id=v.prompt join rooms r on r.room=p.room
    where v.viewer in (select uid from people)
  ), timeline as (
    select jsonb_build_object(
      'activated',count(*),
      'observed6h',count(*) filter(where activated_at+interval '6 hours'<=window_end),
      'firstMessage6h',count(*) filter(where activated_at+interval '6 hours'<=window_end and first_message<=activated_at+interval '6 hours'),
      'introIncomplete6h',count(*) filter(where activated_at+interval '6 hours'<=window_end and introductions<4),
      'observed24h',count(*) filter(where activated_at+interval '24 hours'<=window_end),
      'atLeast3Authors24h',count(*) filter(where activated_at+interval '24 hours'<=window_end and authors_day>=3),
      'reciprocalGroups',count(*) filter(where reciprocal),
      'observedOriginalWindow',count(*) filter(where original_deadline<=window_end),
      'agreedOriginalWindow',count(*) filter(where original_deadline<=window_end and first_agreement<original_deadline),
      'agreedAfterExtension',count(*) filter(where first_agreement>=original_deadline and extension_count>0),
      'extensionGranted',count(*) filter(where extension_count>0),
      'expired',count(*) filter(where state='EXPIRED' and ended_at<=window_end),
      'closedEarly',count(*) filter(where state='CLOSED' and ended_at<original_deadline and ended_at<=window_end),
      'established',count(*) filter(where established_at<=window_end)
    ) counts from room_timeline
  )
  select jsonb_build_object('window',jsonb_build_object('from',window_start,'through',window_end),
    'timeline',(select counts from timeline),
    'prompts',jsonb_build_object(
      'shown',(select count(*) from prompt_views where shown_at<=window_end),
      'answered',(select count(*) from prompt_views where answered_at<=window_end),
      'dismissed',(select count(*) from prompt_views where dismissed_at<=window_end),
      'notified',(select count(*) from prompt_views where notified_at<=window_end)),
    'observations',(select coalesce(jsonb_agg(to_jsonb(a) order by event,source,detail),'[]') from intake a),
    'interest',(select coalesce(jsonb_agg(to_jsonb(a) order by source),'[]') from interest_funnel a),
    'joint',(select coalesce(jsonb_agg(to_jsonb(a) order by source,entry),'[]') from joint_funnel a),
    'guardrails',jsonb_build_object(
      'reports',(select count(*) from public.reports where reporter in (select uid from people) and created_at between window_start and window_end),
      'blocks',(select count(*) from public.user_blocks where blocker in (select uid from people) and created_at between window_start and window_end),
      'rewardReversals',(select count(*) from app_private.friend_points where owner in (select uid from people)
        and reason='revoke_reward' and created_at between window_start and window_end),
      'agreementGroupsExpired',(select count(*) from room_timeline where first_agreement is not null and state='EXPIRED' and ended_at<=window_end)
    ),
    'pilot',app_private.v12_friend_group_pilot(roster,window_start,window_end)) into result;
  return result;
end $$;
revoke all on function app_private.v123_engagement_pilot(uuid[],timestamptz,timestamptz) from public,anon,authenticated;
