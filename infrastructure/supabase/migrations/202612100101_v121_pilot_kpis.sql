-- Enrollment counts early OAuth drop-offs. Meeting rates use complete follow-up windows.
create or replace function app_private.v12_friend_group_pilot(roster uuid[], first_at timestamptz, observed_at timestamptz)
returns jsonb language plpgsql stable set search_path='' as $$
declare last_at timestamptz; result jsonb;
begin
  if app_private.mock() or (select environment from app_private.runtime)<>'production' then return '{}'::jsonb; end if;
  if coalesce(cardinality(roster),0) not between 1 and 24 or first_at is null or observed_at is null
    or observed_at<first_at or observed_at>app_private.clock() then
    raise exception '동의한 파일럿 참가자와 유효한 관찰 기간을 확인해 주세요.';
  end if;
  last_at:=least(first_at+interval '14 days',observed_at);
  with roster_users as materialized (
    select distinct u.id as uid from auth.users u
    where u.id=any(roster) and not coalesce(u.is_anonymous,false) and u.deleted_at is null
      and not exists(select 1 from public.identity_verifications i where i.user_id=u.id and i.provider='mock')
      and not exists(select 1 from public.face_verifications f where f.user_id=u.id and f.provider='mock')
  ), enrollment as materialized (
    select a.user_id as uid,min(a.created_at) as started_at
    from roster_users u join auth.identities a on a.user_id=u.uid
    where a.provider in ('kakao','google','apple')
    group by a.user_id having min(a.created_at) between first_at and last_at
  ), signup_completed as (
    select distinct e.uid from enrollment e join public.audit_logs a on a.actor=e.uid
    where a.event='signup_completed' and a.created_at between e.started_at and last_at
  ), people as materialized (
    select u.uid from roster_users u
    join app_private.v12_pilot_members v on v.uid=u.uid and v.approved
    where exists(select 1 from public.identity_verifications i where i.user_id=u.uid and i.provider='portone_v2'
      and i.verified_at<=last_at)
    and exists(select 1 from app_private.v12_policy_acceptances c where c.uid=u.uid and c.accepted_at<=last_at)
  ), events as materialized (
    select l.actor,l.event,l.entity,l.created_at from public.audit_logs l join people p on p.uid=l.actor
    where l.event like 'friend_group_%' and l.created_at between first_at and last_at
  ), applications as (
    select actor, min(created_at) requested_at from events where event='friend_group_queued' group by actor
  ), offered as materialized (
    select p.actor,p.entity,min(p.created_at) offered_at,min(q.requested_at) requested_at
    from events p join applications q using(actor)
    join app_private.friend_group_matches m on m.id=p.entity and m.activation_v113
    where p.event='friend_group_proposed' and p.created_at>=q.requested_at group by p.actor,p.entity
  ), rooms as materialized (
    select distinct m.room from app_private.friend_group_matches m join offered o on o.entity=m.id
    join public.groups g on g.id=m.room where g.activated_at<=last_at
  ), stages as (
    select event,count(distinct actor) users from events e where exists(select 1 from rooms r where r.room=e.entity)
    and event in ('friend_group_active','friend_group_intro_started','friend_group_intro_complete',
      'friend_group_chat_entered','friend_group_first_activity_seen','friend_group_first_activity_voted')
    group by event
  ), talk as materialized (
    select m.id,m.group_id,m.author,m.reply_id from public.messages m join rooms r on r.room=m.group_id
    join people p on p.uid=m.author where m.kind='TEXT' and m.created_at between first_at and last_at
  ), active_users as materialized (
    select distinct e.actor,e.entity from events e join rooms r on r.room=e.entity where e.event='friend_group_active'
  ), talkers as (
    select group_id,author,count(*) messages from talk group by group_id,author
  ), activity as materialized (
    select a.* from app_private.friend_group_activities a join rooms r on r.room=a.room where a.created_at<=last_at
  ), appointments as materialized (
    select p.* from app_private.v7_proposals p join activity a on a.id=p.friend_activity where p.created_at<=last_at
  ), holds as materialized (
    select d.*,p.ends_at,p.status,x.checked_at from app_private.v12_payments d
    join appointments p on (p.id,p.version)=(d.proposal,d.version)
    join app_private.v7_participants x on (x.proposal_id,x.user_id)=(d.proposal,d.person)
    join people u on u.uid=d.person where d.channel_mode='LIVE' and d.paid_at between first_at and last_at
  ), activity_checks as materialized (
    select p.id,p.starts_at,x.user_id,
      p.host=any(roster) and (p.direct_peer is not null or (a.id is not null and a.system_template is null)) as voluntary,
      case when x.checked_at between p.verified_at-make_interval(mins=>c.overlap_minutes) and p.verified_at
        and p.verified_at<=observed_at then 'GPS'
        when d.review_result='CONFIRMED_ATTENDANCE' and d.reviewed_at<=observed_at then 'OPERATOR' end as proof
    from app_private.v7_proposals p join app_private.v7_participants x on p.id=x.proposal_id
    join people u on u.uid=x.user_id
    left join app_private.friend_group_activities a on a.id=p.friend_activity
    join app_private.v12_payments d on (d.proposal,d.version,d.person)=(p.id,p.version,x.user_id)
      and d.channel_mode='LIVE' and d.paid_at is not null
    cross join public.app_config c
    where p.status='CONFIRMED' and x.status='JOINED' and x.consent_version=p.version
      and p.starts_at between first_at and observed_at
  ), attendance as materialized (
    select id,starts_at,user_id,voluntary,proof from activity_checks where proof is not null
    union all
    select s.id,s.starts_at,a.uid,false,'OPERATOR'
    from app_private.experience_attendance a join people u on u.uid=a.uid
    join app_private.experience_sessions s on s.id=a.session
    join app_private.experience_cohorts c on c.id=s.cohort
    join app_private.experience_programs p on p.id=c.program and not p.fixture
    where a.source='HOST' and s.starts_at between first_at and observed_at and s.ends_at<=observed_at
      and a.recorded_at<=observed_at and c.status<>'CANCELLED'
  ), mature_applications as (
    select * from applications where requested_at+interval '14 days'<=observed_at
  ), first_shared as materialized (
    select a.user_id,min(a.starts_at) first_meeting from attendance a join applications q on q.actor=a.user_id
    where a.starts_at between q.requested_at and q.requested_at+interval '14 days'
      and exists(select 1 from attendance b where b.id=a.id and b.user_id<>a.user_id)
    group by a.user_id
  ), mature as (
    select f.* from first_shared f where f.first_meeting+interval '30 days'<=observed_at
  ), repeaters as (
    select distinct f.user_id from mature f
    join attendance a on a.user_id=f.user_id and a.starts_at=f.first_meeting
    join attendance b on b.id=a.id and b.user_id<>a.user_id
    join attendance later on later.user_id=a.user_id and later.id<>a.id and later.voluntary
      and later.starts_at>a.starts_at and later.starts_at<=a.starts_at+interval '30 days'
    join attendance peer on (peer.id,peer.user_id)=(later.id,b.user_id)
    join app_private.v7_proposals proposed on proposed.id=later.id and proposed.host in (a.user_id,b.user_id)
  ), ledger as (
    select owner,sum(greatest(delta,0)) earned,sum(greatest(-delta,0)) spent
    from app_private.friend_points l join people u on u.uid=l.owner
    where l.created_at between first_at and last_at group by owner
  )
  select jsonb_build_object(
    'window',jsonb_build_object('firstAt',first_at,'initialThrough',last_at,'observedThrough',observed_at),
    'signup',jsonb_build_object(
      'signedInVisitUsers',(select count(distinct a.actor) from public.audit_logs a join people p on p.uid=a.actor
        where a.event='pilot_member_visited' and a.created_at between first_at and last_at),
      'startedUsers',(select count(*) from enrollment),
      'providerUsers',(select count(*) from enrollment),
      'policyUsers',(select count(distinct a.uid) from app_private.v12_policy_acceptances a join enrollment p on p.uid=a.uid
        where a.accepted_at between p.started_at and last_at),
      'verifiedIdentityUsers',(select count(distinct a.user_id) from public.identity_verifications a join enrollment p on p.uid=a.user_id
        where a.provider='portone_v2' and a.verified_at between p.started_at and last_at),
      'submittedPhotoUsers',(select count(distinct a.actor) from public.audit_logs a join enrollment p on p.uid=a.actor
        where a.event='pilot_photo_submitted' and a.created_at between p.started_at and last_at),
      'operatorVerifiedUsers',(select count(distinct a.entity) from public.audit_logs a join enrollment p on p.uid=a.entity
        where a.event in ('pilot_face_approve_in_person','pilot_face_approve_video') and a.created_at between p.started_at and last_at),
      'completedProfileUsers',(select count(*) from signup_completed)),
    'operations',jsonb_build_object(
      'manualEmails',(select count(*) from app_private.v12_manual_deliveries d join people p on p.uid=d.owner
        where d.sent_at between first_at and last_at),
      'operatorVerifiedAttendance',(select count(*) from attendance where proof='OPERATOR'),
      'automaticMatchingOnly',true),
    'matching',jsonb_build_object(
      'participants',(select count(*) from people),'applied',(select count(*) from applications),
      'offered',(select count(distinct actor) from offered),'proposedGroups',(select count(distinct entity) from offered),
      'accepted',(select count(distinct e.actor) from events e join offered o using(actor,entity) where e.event='friend_group_accepted'),
      'activatedGroups',(select count(*) from rooms),
      'replacements',(select coalesce(sum(greatest(offers.n-4,0)),0)
        from (select count(*) n from public.audit_logs l
          join app_private.friend_group_matches m on m.id=l.entity
          where l.event='friend_group_proposed' and l.created_at between m.created_at and last_at
            and exists(select 1 from offered o where o.entity=m.id) group by m.id) offers),
      'firstOfferMedianHours',(select round((percentile_cont(.5) within group(order by hours))::numeric,2)
        from (select extract(epoch from (min(offered_at)-min(requested_at)))/3600 hours from offered group by actor) t),
      'expired',(select count(distinct (actor,entity)) from events where event='friend_group_offer_expired'),
      'becameIneligible',(select count(distinct (actor,entity)) from events where event='friend_group_ineligible')),
    'activation',jsonb_build_object(
      'usersByEvent',(select coalesce(jsonb_object_agg(event,users),'{}') from stages),
      'textAuthors',(select count(distinct author) from talk),'textMessages',(select count(*) from talk),
      'roomsWithReply',(select count(distinct r.group_id) from talk r join talk q on q.id=r.reply_id and q.author<>r.author),
      'roomsWithReciprocalExchange',(select count(distinct l.room) from app_private.friend_points l join rooms r on r.room=l.room
         where l.reason='exchange' and l.created_at between first_at and last_at),
      'medianTopAuthorSharePct',(select round((100*percentile_cont(.5) within group(order by share))::numeric,1)
        from (select max(messages)::numeric/sum(messages) share from talkers group by group_id) t),
      'proposedActivities',(select count(*) from activity),'openedCommitments',(select count(*) from appointments),
      'confirmedActivities',(select count(distinct entity) from events where event='friend_group_activity_confirmed'),
      'depositEligible',(select count(*) from appointments p join app_private.v7_participants x on x.proposal_id=p.id
        join people u on u.uid=x.user_id),
      'livePayments',(select count(*) from holds),
      'gpsCheckIns',(select count(*) from holds where checked_at<=last_at),
      'operatorAttendance',(select count(*) from holds where review_result='CONFIRMED_ATTENDANCE' and reviewed_at<=last_at),
      'selfReports',(select count(distinct (actor,entity)) from events where event='friend_group_activity_attendance_self'),
      'completedRefunds',(select count(*) from holds where returned_at<=last_at),
      'attendanceDue',(select count(*) from holds where status='CONFIRMED' and ends_at<last_at),
      'unverifiedAttendanceDue',(select count(*) from holds where status='CONFIRMED' and ends_at<last_at
        and (checked_at is null or checked_at>last_at) and
        (review_result is distinct from 'CONFIRMED_ATTENDANCE' or reviewed_at>last_at)),
      'reports',(select count(*) from public.reports q join rooms r on r.room=q.target_group
        join people u on u.uid=q.reporter where q.created_at between first_at and last_at)),
    'relationships',jsonb_build_object(
      'interests',(select count(*) from app_private.activity_introductions i join people u on u.uid=i.sender
        where i.scope in ('friend_group','recall') and i.created_at between first_at and last_at),
      'acceptedInterestsAtRead',(select count(*) from app_private.activity_introductions i join people u on u.uid=i.sender
        where i.scope in ('friend_group','recall') and i.state='ACCEPTED' and i.created_at between first_at and last_at),
      'jointProgramRequests',(select count(*) from app_private.joint_experience_requests q join people u on u.uid=q.sender
        where q.discovery_scope='friend_group' and q.created_at between first_at and last_at),
      'pairActivities',(select count(*) from activity where peer is not null and state='CONFIRMED'),
      'groupFollowUps',(select count(*) from activity where peer is null and state='CONFIRMED' and system_template is null),
      'crossGroupVerifiedProgramPairs',(select count(distinct (a.user_id,b.user_id))
        from attendance a join attendance b on a.id=b.id and a.user_id<b.user_id
        join app_private.experience_sessions s on s.id=a.id
        join app_private.friend_group_program_selections x on (x.cohort,x.uid)=(s.cohort,a.user_id)
        join app_private.friend_group_program_selections y on (y.cohort,y.uid,y.version)=(x.cohort,b.user_id,x.version)
        where x.room<>y.room and a.starts_at<=last_at)),
    'points',jsonb_build_object(
      'earningUsers',(select count(*) from ledger where earned>0),'spendingUsers',(select count(*) from ledger where spent>0),
      'medianEarned',(select percentile_cont(.5) within group(order by earned) from ledger),
      'medianSpent',(select percentile_cont(.5) within group(order by spent) from ledger)),
    'outcomes',jsonb_build_object(
      'firstSharedWithin14Days',(select count(*) from first_shared f join mature_applications a on a.actor=f.user_id),
      'firstAttendanceDenominator',(select count(*) from mature_applications),
      'samePeerVoluntaryRepeatWithin30Days',(select count(*) from repeaters),
      'repeatDenominator',(select count(*) from mature)),
    'kpi',jsonb_build_object(
      'signup',jsonb_build_object('numerator',(select count(*) from signup_completed),'denominator',(select count(*) from enrollment)),
      'offer',jsonb_build_object('numerator',(select count(distinct actor) from offered),'denominator',(select count(*) from applications)),
      'chat',jsonb_build_object('numerator',(select count(distinct t.author) from talk t join active_users a on (a.actor,a.entity)=(t.author,t.group_id)),
        'denominator',(select count(distinct actor) from active_users)),
      'meeting14',jsonb_build_object('numerator',(select count(*) from first_shared f join mature_applications a on a.actor=f.user_id),
        'denominator',(select count(*) from mature_applications)),
      'repeat30',jsonb_build_object('numerator',(select count(*) from repeaters),'denominator',(select count(*) from mature)))
  ) into result;
  return result;
end $$;

revoke all on function app_private.v12_friend_group_pilot(uuid[],timestamptz,timestamptz) from public,anon,authenticated;
