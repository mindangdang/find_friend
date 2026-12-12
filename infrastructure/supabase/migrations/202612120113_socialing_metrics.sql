-- Aggregate a consented pilot cohort with the same eligibility checks as V12.3.
create function public.socialing_pilot_metrics(body jsonb) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare cohort uuid[]; from_at timestamptz; through_at timestamptz; result jsonb;
begin
  if not app_private.is_admin(auth.uid()) or app_private.mock()
    or (select environment from app_private.runtime)<>'production' then return '{}'::jsonb; end if;
  if jsonb_typeof(body) is distinct from 'object' or length(body::text)>2200
    or jsonb_typeof(body->'cohort') is distinct from 'array' then raise exception '파일럿 관찰 조건을 확인해 주세요.'; end if;
  cohort:=array(select distinct value::uuid from jsonb_array_elements_text(body->'cohort'));
  from_at:=(body->>'from')::timestamptz;
  through_at:=(body->>'through')::timestamptz;
  if cardinality(cohort) not between 4 and 24 or from_at is null or through_at is null
    or through_at<from_at or through_at>app_private.clock() or through_at-from_at>interval '90 days' then
    raise exception '동의한 참가자와 최대 90일 관찰 기간을 확인해 주세요.';
  end if;

  with people as materialized (
    select p.uid from app_private.v12_pilot_members p where p.uid=any(cohort) and p.approved
      and exists(select 1 from public.identity_verifications i where i.user_id=p.uid and i.provider='portone_v2'
        and i.verified_at<=through_at)
      and exists(select 1 from app_private.v12_policy_acceptances a where a.uid=p.uid and a.accepted_at<=through_at)
      and not exists(select 1 from public.identity_verifications i where i.user_id=p.uid and i.provider='mock')
      and not exists(select 1 from public.face_verifications f where f.user_id=p.uid and f.provider='mock')
  ), units as materialized (
    select u.* from app_private.socialing_units u where u.created_at between from_at and through_at
      and u.owner in (select uid from people) and (u.partner is null or u.partner in (select uid from people))
  ), offered as materialized (
    select s.match,s.composition,m.room,m.created_at,e.activated_at,e.original_deadline,e.established_at
      from app_private.socialing_matches s join app_private.friend_group_matches m on m.id=s.match
      left join app_private.friend_group_engagement e on e.room=m.room
      where m.created_at between from_at and through_at
        and (select count(*) from app_private.friend_group_offers f where f.match=s.match)=4
        and not exists(select 1 from app_private.friend_group_offers f where f.match=s.match and f.uid not in (select uid from people))
  ), appointments as materialized (
    select o.room,p.id,p.version,p.starts_at,p.ends_at,p.verified_at,p.status,
      count(*) filter(where x.checked_at between p.starts_at-interval '1 hour' and through_at) as visits
    from offered o join app_private.friend_group_activities a on a.room=o.room and a.peer is null
    join app_private.v7_proposals p on p.friend_activity=a.id
    join app_private.v7_participants x on x.proposal_id=p.id and x.user_id in (select uid from people)
    where p.created_at<=through_at
    group by o.room,p.id
  ), stages as (
    select o.composition,count(*) proposed,
      count(*) filter(where o.activated_at<=through_at) activated,
      count(*) filter(where o.original_deadline<=through_at) observed_original_window,
      count(*) filter(where o.original_deadline<=through_at and exists(select 1 from public.audit_logs l
        where l.entity=o.room and l.event='friend_engagement_agreed' and l.created_at<o.original_deadline)) agreed_in_original_window,
      count(*) filter(where exists(select 1 from appointments a where a.room=o.room and a.ends_at<=through_at
        and a.status='CONFIRMED')) scheduled_window_elapsed,
      count(*) filter(where o.established_at<=through_at) verified_first_meeting,
      count(*) filter(where o.established_at+interval '30 days'<=through_at) observed_30_days,
      count(*) filter(where o.established_at+interval '30 days'<=through_at and
        (select count(*) from appointments a where a.room=o.room and a.verified_at<=o.established_at+interval '30 days' and a.visits>=2)>1)
        met_again_in_30_days
    from offered o group by o.composition
  )
  select jsonb_build_object(
    'eligiblePeople',(select count(*) from people),
    'window',jsonb_build_object('from',from_at,'through',through_at),
    'invites',(select jsonb_build_object('created',count(*) filter(where paired),
      'accepted',count(*) filter(where paired and exists(select 1 from public.audit_logs l
        where l.entity=u.id and l.event='socialing_invite_accepted' and l.created_at<=through_at)),
      'queued',count(*) filter(where joined_at<=through_at)) from units u),
    'groups',(select coalesce(jsonb_agg(to_jsonb(s) order by s.composition),'[]') from stages s),
    'shares',(select count(*) from public.audit_logs l join offered o on o.room=l.entity
      where l.actor in (select uid from people) and l.event in ('socialing_share_posted','socialing_mission_posted','socialing_photo_posted')
        and l.created_at between from_at and through_at),
    'benefits',(select jsonb_build_object('issued',count(*),'redeemed',count(*) filter(where c.used_at<=through_at))
      from app_private.socialing_benefit_claims c join offered o on o.room=c.room
      join app_private.socialing_benefits b on b.id=c.benefit and not b.fixture where c.claimed_at between from_at and through_at),
    'reports',(select count(*) from public.reports r join offered o on o.room=r.target_group
      where r.reporter in (select uid from people) and r.created_at between from_at and through_at)
  ) into result;
  return result;
end $$;
revoke all on function public.socialing_pilot_metrics(jsonb) from public,anon,authenticated;
grant execute on function public.socialing_pilot_metrics(jsonb) to authenticated;
