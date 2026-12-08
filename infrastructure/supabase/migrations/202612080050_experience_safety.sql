-- Retain V7 relationship behavior and add people who actually met and mutually opted in.
create or replace function app_private.v7_met(a uuid,b uuid) returns boolean
language sql stable set search_path='' as $$
  select a<>b and not app_private.discovery_blocked(a,b) and (app_private.met(a,b)
    or exists(select 1 from app_private.v7_participants x join app_private.v7_participants y using(proposal_id)
      where x.user_id=a and y.user_id=b and x.checked_at is not null and y.checked_at is not null
        and app_private.v7_verified_attendee(x.proposal_id,a) and app_private.v7_verified_attendee(x.proposal_id,b))
    or exists(select 1 from app_private.experience_attendance x
      where x.uid=a and x.source='HOST' and app_private.experience_shared(x.session,a,b)
        and app_private.experience_mutual(x.session,'AFTER',a,b)))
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
      and app_private.experience_shared(s.id,v7_friend_list.uid,y.uid) and app_private.experience_mutual(s.id,'AFTER',v7_friend_list.uid,y.uid)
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

-- Cancel future joint attendance when a safety rule lands, without exposing its source.
create function app_private.experience_rescind_pair(actor_id uuid,peer_id uuid) returns void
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
    where c.status in ('RECRUITING','CLOSED') and exists(
      select 1 from app_private.experience_sessions s where s.cohort=c.id and s.starts_at>app_private.clock())
  loop
    perform app_private.experience_cancel_member(item.id,item.target,null);
  end loop;
end $$;

create function app_private.experience_safety_block() returns trigger
language plpgsql security definer set search_path='' as $$
declare target uuid;
begin
  if tg_table_name='user_blocks' then
    perform app_private.experience_rescind_pair(new.blocker,new.blocked);
  else
    for target in select p.uid from app_private.experience_members p
      where p.uid<>new.owner_id and app_private.verified_contact_digest(p.uid)=new.digest group by p.uid
    loop
      perform app_private.experience_rescind_pair(new.owner_id,target);
    end loop;
  end if;
  return new;
end $$;

create trigger experience_public_block after insert on public.user_blocks
for each row execute function app_private.experience_safety_block();
create trigger experience_contact_block after insert on app_private.contact_blocks
for each row execute function app_private.experience_safety_block();

create function app_private.experience_choice_retracted() returns trigger
language plpgsql security definer set search_path='' as $$
declare member record;
begin
  for member in select m.cohort,m.uid from app_private.experience_members m
    join app_private.experience_cohorts c on c.id=m.cohort and c.status in ('RECRUITING','CLOSED')
    join app_private.experience_sessions source on source.id=old.scope and source.cohort=c.source
    where m.state<>'CANCELLED' and ((m.uid,m.requires)=(old.owner,old.peer) or (m.uid,m.requires)=(old.peer,old.owner))
      and not exists(select 1 from app_private.experience_sessions s where s.cohort=c.id and s.starts_at<=app_private.clock())
  loop
    perform app_private.experience_cancel_member(member.cohort,member.uid,null);
  end loop;
  return old;
end $$;

create trigger experience_retract_after_choice after delete on app_private.experience_choices
for each row when (old.phase='AFTER') execute function app_private.experience_choice_retracted();

revoke all on function app_private.experience_rescind_pair(uuid,uuid),app_private.experience_safety_block(),
  app_private.experience_choice_retracted() from public,anon,authenticated;
