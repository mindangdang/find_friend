-- V11 fixtures only for the identified Interactive Demo. Keep all previous demo records.
do $$
begin
  if not app_private.mock() or inet_server_port()<>61842 or not exists(
    select 1 from app_private.interactive_demo where singleton and stack_id=current_setting('dongne.demo_stack_id',true)
  ) then raise exception 'Expected the identified Interactive Demo stack.'; end if;
end $$;
alter table app_private.interactive_demo add column if not exists friend_groups_seeded boolean not null default false;

create function pg_temp.friend_demo_user(slot int) returns uuid language sql immutable as $$
  select ('10000000-0000-4000-8000-'||lpad(slot::text,12,'0'))::uuid
$$;

do $$
declare
  match_a uuid:='91000000-0000-4000-8000-000000000001';
  match_b uuid:='91000000-0000-4000-8000-000000000002';
  offer uuid:='91000000-0000-4000-8000-000000000003';
  vote_id uuid:='92000000-0000-4000-8000-000000000001';
  confirmed_id uuid:='92000000-0000-4000-8000-000000000002';
  shared_cohort uuid:='62000000-0000-4000-8000-000000000027';
  room_a uuid; room_b uuid;
  t timestamptz:=app_private.clock();
  person_a uuid:=pg_temp.friend_demo_user(6);
  person_b uuid:=pg_temp.friend_demo_user(7);
  person_c uuid:=pg_temp.friend_demo_user(8);
  person_d uuid:=pg_temp.friend_demo_user(10);
  person_e uuid:=pg_temp.friend_demo_user(11);
  person_f uuid:=pg_temp.friend_demo_user(17);
  returning_peer uuid:=pg_temp.friend_demo_user(12);
  proposal uuid;
begin
  if (select friend_groups_seeded from app_private.interactive_demo where singleton) then return; end if;
  perform app_private.lock_state();
  insert into app_private.friend_group_matches(id,expires_at) values
    (match_a,t+interval '24 hours'),(match_b,t+interval '24 hours'),(offer,t+interval '24 hours');

  insert into app_private.friend_group_queue(uid,state,match,min_age,max_age,km,schedule,occupation,purpose,budget,
    share_basics,share_photo,receive)
  select pg_temp.friend_demo_user(v.slot),v.state,v.match,19,39,15,
    array['WEEKEND','WEEKDAY_AFTERNOON'],
    case when v.slot in (5,8,19) then 'student' else 'employee' end,'friend',15000,
    v.slot not in (7,13),v.slot not in (7,16),v.slot not in (18,19)
  from (values (6,'ACCEPTED',match_a),(7,'ACCEPTED',match_a),(8,'ACCEPTED',match_a),(19,'ACCEPTED',match_a),
    (10,'ACCEPTED',match_b),(11,'ACCEPTED',match_b),(12,'ACCEPTED',match_b),(17,'ACCEPTED',match_b),
    (9,'PROPOSED',offer),(13,'ACCEPTED',offer),(16,'ACCEPTED',offer),(18,'ACCEPTED',offer),(20,'WAITING',null)) v(slot,state,match);
  insert into app_private.friend_group_offers(match,uid)
    select match,uid from app_private.friend_group_queue where match in (match_a,match_b,offer);

  perform app_private.friend_match_ready(match_a);
  perform app_private.friend_match_ready(match_b);
  select room into strict room_a from app_private.friend_group_matches where id=match_a and state='ACTIVE';
  select room into strict room_b from app_private.friend_group_matches where id=match_b and state='ACTIVE';

  -- One new viewer and one active group with example messages and private, accepted interest.
  update app_private.friend_group_queue q
  set intro_seen=array(select peer.uid from app_private.friend_group_queue peer where peer.match=q.match and peer.uid<>q.uid)
  where q.match=match_a and q.uid<>person_c;
  update public.groups set activated_at=t-interval '8 days' where id=room_b;
  update public.group_members set joined_at=t-interval '8 days' where group_id=room_b;
  insert into public.messages(group_id,author,body,kind,created_at) values
    (room_a,person_a,'이번 주말 망원한강공원에서 가볍게 산책할까요?','TEXT',t),
    (room_a,person_b,'좋아요! 천천히 걸으면서 이야기해요.','TEXT',t);
  perform set_config('request.jwt.claim.sub',person_a::text,true);
  perform public.friend_points('interest',jsonb_build_object('scope','friend_group','id',room_a,'peer',person_b));
  select id into strict proposal from app_private.activity_introductions where sender=person_a and recipient=person_b and context_id=room_a;
  perform set_config('request.jwt.claim.sub',person_b::text,true);
  perform public.activity_connections('accept',jsonb_build_object('id',proposal));

  -- Open poll, confirmed subgroup activity and an accepted pair with a low starting balance.
  insert into app_private.friend_group_activities(id,room,proposer,title,venue,budget,minutes,minimum,options,state,chosen,deposit_required) values
    (vote_id,room_a,person_a,'주말 한강 산책','망원한강공원 안내센터',0,60,2,array[t+interval '3 days',t+interval '4 days'],'VOTING',null,true),
    (confirmed_id,room_b,person_d,'동네 책방 둘러보기','동네 책방 입구',0,75,2,array[t+interval '5 days'],'CONFIRMED',1,false);
  insert into app_private.friend_group_ballots(activity,uid,choices,confirmed) values
    (vote_id,person_a,array[1,2],false),(vote_id,person_b,array[1],false),
    (confirmed_id,person_d,array[1],true),(confirmed_id,person_e,array[1],true);
  perform set_config('request.jwt.claim.sub',person_e::text,true);
  perform public.friend_points('interest',jsonb_build_object('scope','friend_group','id',room_b,'peer',person_f));

  -- A shared program keeps existing individual registrations independent.
  insert into app_private.friend_group_programs(room,cohort,version,proposed_by)
    select room_a,c.id,c.version,person_a from app_private.experience_cohorts c where c.id=shared_cohort
    union all select room_b,c.id,c.version,person_d from app_private.experience_cohorts c where c.id=shared_cohort;
  insert into app_private.friend_group_program_selections(room,cohort,version,uid)
    select room_a,c.id,c.version,person_c from app_private.experience_cohorts c where c.id=shared_cohort
    union all select room_b,c.id,c.version,person_d from app_private.experience_cohorts c where c.id=shared_cohort;

  -- Reuse completed hosted sessions where both demo groups have attended.
  with shared as (
    select distinct s.cohort
    from app_private.experience_attendance a
    join app_private.experience_attendance b on b.session=a.session and b.uid=returning_peer and b.source='HOST'
    join app_private.experience_sessions s on s.id=a.session
    where a.uid=person_a and a.source='HOST' and s.ends_at<=t
  )
  insert into app_private.friend_group_programs(room,cohort,version,proposed_by)
    select f.room,c.id,c.version,f.uid
    from shared s join app_private.experience_cohorts c on c.id=s.cohort
    cross join (values(room_a,person_a),(room_b,returning_peer)) f(room,uid) on conflict do nothing;
  insert into app_private.friend_group_program_selections(room,cohort,version,uid)
    select room,cohort,version,proposed_by from app_private.friend_group_programs f
    where f.cohort<>shared_cohort and (f.room,f.proposed_by) in ((room_a,person_a),(room_b,returning_peer)) on conflict do nothing;
  insert into app_private.recall_consent(session,uid)
    select a.session,a.uid from app_private.experience_attendance a
    join app_private.experience_sessions s on s.id=a.session
    where a.uid in (person_a,returning_peer) and a.source='HOST' and s.ends_at<=t
      and exists(select 1 from app_private.friend_group_program_selections f where f.cohort=s.cohort and f.uid=a.uid)
    on conflict do nothing;

  update app_private.interactive_demo
    set friend_groups_seeded=true,stats=stats||jsonb_build_object('친구 그룹',2,'그룹 활동',2) where singleton;
end $$;

insert into app_private.program_exchange_plans(cohort,multiple_groups,methods,together)
  select c.id,true,array['MIXED','ROTATION'],'처음에는 그룹끼리 인사하고, 이후에는 조를 섞어 함께 활동해요.'
  from app_private.experience_cohorts c where c.id='62000000-0000-4000-8000-000000000027'
  on conflict(cohort) do nothing;
