-- Read only the caller's attendance and payment facts, including after group exit.
create index meeting_participants_by_user on public.meeting_participants(user_id,meeting_id,version desc);

create function public.my_activity_facts(action text, body jsonb default '{}') returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare who uuid:=auth.uid();
begin
  if action is distinct from 'list' or body is distinct from '{}'::jsonb
    or who is null or not app_private.active(who) then
    raise exception '내 활동을 확인할 수 없어요.';
  end if;

  return jsonb_build_object(
    'programs',(select coalesce(jsonb_agg(jsonb_build_object('id',m.cohort,
        'ended',c.status='COMPLETED' or coalesce(s.ends_at<=app_private.clock(),false),
        'attended',coalesce(s.attended,false),'payment',app_private.experience_payment(m.cohort,who))), '[]')
      from app_private.experience_members m
      join app_private.experience_cohorts c on c.id=m.cohort
      join app_private.experience_programs p on p.id=c.program and (not p.fixture or app_private.mock())
      left join lateral (
        select max(k.ends_at) as ends_at, bool_or(a.source='HOST' and k.ends_at<=app_private.clock()) as attended
        from app_private.experience_sessions k
        left join app_private.experience_attendance a on (a.session,a.uid)=(k.id,who)
        where k.cohort=m.cohort
      ) s on true where m.uid=who),
    'legacy',(select coalesce(jsonb_agg(to_jsonb(x)), '[]') from (
      select distinct on (m.id) m.id,m.title,m.starts_at as "startsAt",m.status,q.state,
        coalesce(m.closed_at is not null or m.status in ('CLOSED','CANCELLED'),false) as ended,d.status as deposit
      from public.meeting_participants q
      join public.meetings m on m.id=q.meeting_id
      left join public.deposits d on (d.meeting_id,d.user_id,d.version)=(q.meeting_id,q.user_id,q.version)
      where q.user_id=who and not app_private.member(who,m.group_id)
      order by m.id,q.version desc
    ) x),
    'appointments',(select coalesce(jsonb_agg(jsonb_build_object('id',coalesce(a.id,p.id),'proposal',p.id,
        'kind',case when a.id is not null then 'group' else 'direct' end,
        'title',coalesce(a.title,i.label),'startsAt',p.starts_at,
        'status',app_private.v7_status(p),'state',q.status,
        'attended',receipt.data->>'attendance' is not null,
        'canCheckIn',coalesce((receipt.data->>'canCheckIn')::boolean,false),
        'canDeposit',coalesce((receipt.data->>'canDeposit')::boolean,false),
        'deposit',coalesce(receipt.data->>'deposit',d.state,
          case when f.refunded_at is not null then 'REFUNDED' when f.held_at is not null then 'HELD' end))), '[]')
      from app_private.v7_participants q
      join app_private.v7_proposals p on p.id=q.proposal_id
      join app_private.intent_activities i on i.id=p.activity
      left join app_private.friend_group_activities a on a.id=p.friend_activity
      cross join lateral (
        select case when app_private.mock() then app_private.friend_commitment_view(who,p)
          else app_private.v12_activity_payment(who,p) end as data
      ) receipt
      left join lateral (
        select state from app_private.v12_payments
        where (proposal,person)=(p.id,who) order by version desc limit 1
      ) d on not app_private.mock()
      left join lateral (
        select refunded_at,held_at from app_private.v7_mock_deposits
        where (proposal_id,user_id)=(p.id,who) order by version desc limit 1
      ) f on app_private.mock()
      where q.user_id=who and (a.id is not null or p.pilot_direct_deposit and not app_private.mock()))
  );
end $$;

revoke all on function public.my_activity_facts(text,jsonb) from public,anon,authenticated;
grant execute on function public.my_activity_facts(text,jsonb) to authenticated;
