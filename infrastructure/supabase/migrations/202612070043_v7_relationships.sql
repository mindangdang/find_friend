create table app_private.v7_repeat_interest (
  owner uuid references public.profiles on delete cascade,
  peer uuid references public.profiles on delete cascade,
  primary key(owner,peer), check(owner<>peer)
);
create table app_private.v7_group_interest (
  proposal_id uuid, user_id uuid,
  primary key(proposal_id,user_id),
  foreign key(proposal_id,user_id) references app_private.v7_participants on delete cascade
);
create table app_private.v7_group_sources (
  proposal_id uuid primary key references app_private.v7_proposals on delete cascade,
  group_id uuid unique not null references public.groups on delete cascade
);
alter table app_private.v7_repeat_interest enable row level security;
alter table app_private.v7_group_interest enable row level security;
alter table app_private.v7_group_sources enable row level security;
revoke all on app_private.v7_repeat_interest,app_private.v7_group_interest,app_private.v7_group_sources
  from public,anon,authenticated;

create function app_private.v7_verified_attendee(pid uuid,uid uuid) returns boolean
language sql stable set search_path='' as $$
  select exists(select 1 from app_private.v7_proposals p join app_private.v7_participants x on x.proposal_id=p.id
    cross join public.app_config c where p.id=pid and x.user_id=uid and app_private.active(uid)
    and p.status='CONFIRMED' and p.verified_at is not null and x.consent_version=p.version
    and x.checked_at between p.verified_at-make_interval(mins=>c.overlap_minutes) and p.verified_at)
$$;

create function app_private.v7_met(a uuid,b uuid) returns boolean
language sql stable set search_path='' as $$
  select a<>b and not app_private.discovery_blocked(a,b) and (app_private.met(a,b)
    or exists(select 1 from app_private.v7_participants x join app_private.v7_participants y using(proposal_id)
      where x.user_id=a and y.user_id=b and x.checked_at is not null and y.checked_at is not null
        and app_private.v7_verified_attendee(x.proposal_id,a) and app_private.v7_verified_attendee(x.proposal_id,b)))
$$;

-- Reuse the normal Journey and lightning group predicate once everyone opts in to a real group.
alter function app_private.met_in_group(uuid,uuid,uuid) rename to met_in_group_v6;
create or replace function app_private.v7_audience(viewer uuid,target uuid) returns text
language sql stable set search_path='' as $$
  select case when app_private.v7_met(viewer,target) then 'met' else 'new' end
$$;

create function app_private.met_in_group(a uuid,b uuid,gid uuid) returns boolean
language sql stable set search_path='' as $$
  select app_private.met_in_group_v6(a,b,gid) or (a<>b and not app_private.discovery_blocked(a,b)
    and app_private.member(a,gid) and app_private.member(b,gid) and exists(
      select 1 from app_private.v7_group_sources s where s.group_id=gid
        and app_private.v7_verified_attendee(s.proposal_id,a) and app_private.v7_verified_attendee(s.proposal_id,b)))
$$;

create function app_private.v7_friend_list(uid uuid) returns jsonb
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

create function public.v7_relationship(action text,body jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); target uuid:=(body->>'peer')::uuid; pid uuid:=(body->>'id')::uuid;
  p app_private.v7_proposals; roster uuid[]; gid uuid; opted boolean; t timestamptz:=app_private.clock();
begin
  if uid is null or app_private.active(uid) is distinct from true then raise exception '가입 및 인증을 완료해 주세요.'; end if;
  if action is null or action not in ('list','interest','group','group_interest') or length(body::text)>350 then
    raise exception '관계 요청을 확인해 주세요.'; end if;
  perform app_private.limit_action(uid,'v7_relationship_'||action,case when action in ('list','group') then 90 else 25 end);
  if action='list' then return app_private.v7_friend_list(uid); end if;
  if action in ('interest','group_interest') then perform app_private.lock_state(); end if;
  if action='interest' then
    if not coalesce(app_private.v7_met(uid,target),false) or jsonb_typeof(body->'enabled') is distinct from 'boolean'
      then raise exception '함께 만난 친구에게만 재만남 의향을 남길 수 있어요.'; end if;
    if (body->>'enabled')::boolean then
      insert into app_private.v7_repeat_interest values(uid,target) on conflict do nothing;
    else
      delete from app_private.v7_repeat_interest where owner=uid and peer=target;
    end if;
    return app_private.v7_friend_list(uid);
  end if;

  select * into p from app_private.v7_proposals where id=pid;
  if app_private.v7_status(p) is distinct from 'COMPLETED' or not app_private.v7_verified_attendee(pid,uid)
    or not app_private.v7_safe_roster(uid,p) then return null; end if;
  select array_agg(user_id order by user_id) into roster from app_private.v7_participants
    where proposal_id=pid and checked_at is not null and app_private.v7_verified_attendee(pid,user_id);
  if cardinality(roster)<p.min_people then return null; end if;
  select group_id into gid from app_private.v7_group_sources where proposal_id=pid;
  if action='group_interest' and gid is null then
    if jsonb_typeof(body->'enabled') is distinct from 'boolean' then raise exception '그룹 참여 의사를 확인해 주세요.'; end if;
    if (body->>'enabled')::boolean then insert into app_private.v7_group_interest values(pid,uid) on conflict do nothing;
    else delete from app_private.v7_group_interest where proposal_id=pid and user_id=uid; end if;
    if not exists(select 1 from unnest(roster) person where not exists(
      select 1 from app_private.v7_group_interest s where s.proposal_id=pid and s.user_id=person)) then
      insert into public.groups(creator,name,description,status,created_at,activated_at,first_verified_at)
      select p.host,left(a.label||' 친구들',50),'인증된 동네 약속에서 만난 그룹','VERIFIED',t,t,p.verified_at
      from app_private.intent_activities a where a.id=p.activity returning id into gid;
      insert into public.group_members(group_id,user_id,joined_at) select gid,person,t from unnest(roster) person;
      insert into app_private.v7_group_sources values(pid,gid);
      perform app_private.system_message(gid,'다시 만나기로 했어요. 다음 약속을 그룹에서 함께 골라 보세요.');
      perform app_private.event(uid,'v7_group_formed',gid);
    end if;
  end if;
  select exists(select 1 from app_private.v7_group_interest where proposal_id=pid and user_id=uid) into opted;
  return jsonb_build_object('groupId',gid,'myInterest',opted);
exception when data_exception then raise exception '관계 요청을 확인해 주세요.';
end $$;

revoke all on function app_private.v7_verified_attendee(uuid,uuid),app_private.v7_met(uuid,uuid),
  app_private.met_in_group(uuid,uuid,uuid),app_private.met_in_group_v6(uuid,uuid,uuid),
  app_private.v7_friend_list(uuid),public.v7_relationship(text,jsonb) from public,anon,authenticated;
grant execute on function public.v7_relationship(text,jsonb) to authenticated;


-- Keep the legacy checks and grant short-lived photos only to an eligible V7 viewer.
create or replace function public.can_read_profile(uid uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select auth.uid() is not null and (auth.uid()=uid or (
    not app_private.discovery_blocked(auth.uid(),uid)
    and (app_private.visible_person(auth.uid(),uid)
      or app_private.met(auth.uid(),uid) or app_private.lightning_photo_visible(auth.uid(),uid)
      or app_private.v7_profile(auth.uid(),uid) is not null)))
$$;
