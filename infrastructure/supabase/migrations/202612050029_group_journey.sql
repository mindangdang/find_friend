-- Keep the existing timeline sources and private Storage bucket. The new columns
-- represent visibility choices only, and never copy meetings, notes or photos.
alter table app_private.lightning_attendance add column journey_shared boolean not null default false;

-- Existing READY memory photos were explicitly uploaded to share with this group.
alter table app_private.memory_photos add column group_shared boolean not null default true;

create index lightning_group_completed on app_private.lightning_meetings(group_id,starts_at desc,id)
  where status='COMPLETED';
create index meeting_activities_public_venue on app_private.meeting_activities(place,address,meeting_id);

create function app_private.journey_member_visible(viewer uuid,target uuid,gid uuid) returns boolean
language sql stable set search_path='' as $$
  select app_private.member(target,gid) and app_private.active(target)
    and not app_private.discovery_blocked(viewer,target)
$$;

create function public.group_journey_lightning(mid uuid, share boolean default null) returns boolean
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); gid uuid; allowed boolean;
begin
  if uid is null or not app_private.active(uid) then raise exception '가입 및 인증을 완료해 주세요.'; end if;
  perform app_private.limit_action(uid,'group_journey_lightning',30);
  select m.group_id into gid from app_private.lightning_meetings m where m.id=mid and m.status='COMPLETED';
  if gid is null then raise exception '완료한 번개약속만 공유할 수 있어요.'; end if;
  if share is not null then
    perform pg_advisory_xact_lock(hashtextextended(gid::text,21437));
  end if;
  if not app_private.member(uid,gid) then raise exception '현재 그룹 구성원만 이용할 수 있어요.'; end if;
  if share is null then
    select a.journey_shared into allowed from app_private.lightning_attendance a where a.meeting_id=mid and a.user_id=uid;
    if found then return allowed; end if;
  else
    update app_private.lightning_attendance a set journey_shared=share where a.meeting_id=mid and a.user_id=uid;
    if found then return share; end if;
  end if;
  raise exception '참여를 확인한 번개약속만 공유할 수 있어요.';
end $$;
revoke execute on function public.group_journey_lightning(uuid,boolean) from public,anon;
grant execute on function public.group_journey_lightning(uuid,boolean) to authenticated;

create or replace function app_private.group_experience(uid uuid,gid uuid) returns jsonb
language sql stable set search_path='' as $$
  with verified as materialized (
    select m.* from public.meetings m where m.group_id=gid and m.verified_at is not null
  ), visible_members as materialized (
    select p.*,m.joined_at from public.group_members m join public.profiles p using(user_id)
    where m.group_id=gid and m.left_at is null and app_private.journey_member_visible(uid,p.user_id,gid)
  ), totals as (
    select count(*) as meetings,count(distinct a.public_point::extensions.geometry) as places,
      count(distinct a.activity_id) as activities
    from verified m left join app_private.meeting_activities a on (a.meeting_id,a.version)=(m.id,m.version)
  ), regular as (
    select m.id,m.title,coalesce(m.starts_at,m.verified_at) as begins,jsonb_build_object(
      'kind','regular','id',m.id,'title',m.title,'startsAt',coalesce(m.starts_at,m.verified_at),
      'place',a.place,'address',a.address,'activity',a.title,
      'lat',extensions.st_y(a.public_point::extensions.geometry),'lon',extensions.st_x(a.public_point::extensions.geometry),
      'note',r.note,'revisit',r.revisit,
      'canWrite',app_private.attended_verified(uid,m.id) and (r.owner_id=uid or raw.meeting_id is null),
      'attendees',coalesce((select jsonb_agg(jsonb_build_object('id',p.user_id,'name',p.nickname) order by p.nickname,p.user_id)
        from public.meeting_checkins c
        join public.meeting_participants participant using(meeting_id,user_id,version)
        join visible_members p using(user_id)
        where (c.meeting_id,c.version)=(m.id,m.version) and c.status='CHECKED_IN' and participant.state='CHECKED_IN'),'[]'::jsonb)) as record
    from (select * from verified order by starts_at desc nulls last,id limit 50) m
    left join app_private.meeting_activities a on (a.meeting_id,a.version)=(m.id,m.version)
    left join app_private.group_memories raw on raw.meeting_id=m.id
    left join app_private.group_memories r on r.meeting_id=m.id and app_private.journey_member_visible(uid,r.owner_id,gid)
  ), lightning as (
    select m.id,m.activity as title,m.starts_at as begins,jsonb_build_object(
      'kind','lightning','id',m.id,'title',m.activity,'startsAt',m.starts_at,'place',m.venue,'address',m.address,
      'activity',null,'lat',extensions.st_y(place.public_point::extensions.geometry),
      'lon',extensions.st_x(place.public_point::extensions.geometry),'note',null,'revisit',null,'canWrite',false,
      'attendees',coalesce((select jsonb_agg(jsonb_build_object('id',p.user_id,'name',p.nickname) order by p.nickname,p.user_id)
        from app_private.lightning_attendance a join public.profiles p using(user_id)
        where a.meeting_id=m.id and (a.user_id=uid or a.journey_shared)
          and app_private.journey_member_visible(uid,p.user_id,gid)),'[]'::jsonb)) as record
    from app_private.lightning_meetings m
    -- A coordinate can be borrowed only from an identical curated public venue.
    left join lateral (
      select a.public_point from app_private.meeting_activities a where a.place=m.venue and a.address=m.address
      order by a.meeting_id limit 1
    ) place on true
    where m.group_id=gid and m.status='COMPLETED' and app_private.journey_member_visible(uid,m.host,gid)
      and exists(select 1 from app_private.lightning_attendance a where a.meeting_id=m.id
        and (a.user_id=uid or a.user_id=m.host and a.journey_shared))
    order by m.starts_at desc,m.id limit 50
  ), next_meeting as (
    select m.id,m.title,m.starts_at,'regular' as kind from public.meetings m
    where m.group_id=gid and m.starts_at>=app_private.clock() and m.status in ('FUNDING','CONFIRMED')
    union all
    select m.id,m.activity,m.starts_at,'lightning' from app_private.lightning_meetings m
    where m.group_id=gid and m.starts_at>=app_private.clock() and m.status='CONFIRMED'
      and app_private.journey_member_visible(uid,m.host,gid)
      and (m.host=uid or exists(select 1 from app_private.lightning_invitations i
        where i.meeting_id=m.id and i.recipient=uid and i.status='ACCEPTED'))
  )
  select jsonb_build_object('name',g.name,'description',g.description,'createdAt',g.created_at,
    'activatedAt',g.activated_at,'joinedLater',member.joined_at>g.activated_at,
    'activeDays',case when g.activated_at is not null then greatest(0,extract(day from
      (case when g.first_verified_at is null then least(g.deadline,app_private.clock()) else app_private.clock() end)
      -g.activated_at)::int) end,
    'meetings',t.meetings,'places',t.places,'activities',t.activities,
    'members',coalesce((select jsonb_agg(jsonb_build_object('id',p.user_id,'name',p.nickname,
      'photo',case when public.can_read_profile(p.user_id) then p.photo_path end,'bio',p.bio,
      'lifestyle',app_private.lifestyle_public(uid,p.user_id),
      'interests',coalesce((select jsonb_agg(i.label order by i.label) from public.user_interests ui
        join public.interests i on i.id=ui.interest_id where ui.user_id=p.user_id),'[]'::jsonb))
      order by p.joined_at,p.user_id) from visible_members p),'[]'::jsonb),
    'commonInterests',coalesce((select jsonb_agg(label order by label) from (
      select i.label from visible_members p join public.user_interests ui using(user_id)
      join public.interests i on i.id=ui.interest_id group by i.label having count(*)>=2
    ) shared_tags),'[]'::jsonb),
    'finishedQuests',(select count(*) from app_private.group_quests q where q.group_id=gid and q.completed_at is not null),
    'milestones',(select coalesce(jsonb_agg(label order by step),'[]'::jsonb) from (values
      (1,'첫 번째 만남',t.meetings>=1),(2,'두 번째 만남',t.meetings>=2),(3,'다섯 번째 만남',t.meetings>=5),
      (4,'열 번째 만남',t.meetings>=10),(5,'함께한 지 30일',g.activated_at<=app_private.clock()-interval '30 days'),
      (6,'함께한 지 100일',g.activated_at<=app_private.clock()-interval '100 days')) x(step,label,reached) where reached),
    'nextMeeting',(select jsonb_build_object('id',m.id,'title',m.title,'startsAt',m.starts_at,'kind',m.kind)
      from next_meeting m order by m.starts_at,m.id limit 1),
    'shared',(select coalesce(jsonb_agg(jsonb_build_object('id',s.activity_id,'title',s.title,'available',app_private.activity_visible(a))
      order by s.shared_at desc),'[]'::jsonb) from
      (select * from app_private.group_activities where group_id=gid and app_private.journey_member_visible(uid,shared_by,gid)
        order by shared_at desc limit 12) s join app_private.activities a on a.id=s.activity_id),
    'memoryMeetings',case when app_private.experience_enabled('group_memories') then
      (select coalesce(jsonb_agg(record order by begins desc,id),'[]'::jsonb) from (
        select * from (select * from regular union all select * from lightning) source order by begins desc,id limit 50
      ) timeline) else '[]'::jsonb end)
  from public.groups g cross join totals t
  join public.group_members member on (member.group_id,member.user_id)=(g.id,uid) and member.left_at is null
  where g.id=gid
$$;
revoke execute on function app_private.journey_member_visible(uuid,uuid,uuid) from public,anon,authenticated;

-- All chat paths use the same cutoff, including live RLS, reply previews and group previews.
create function app_private.group_chat_since(uid uuid,gid uuid) returns timestamptz
language sql stable set search_path='' as $$
  select m.joined_at from public.group_members m where m.group_id=gid and m.user_id=uid and m.left_at is null
$$;

create function public.can_read_group_message_at(gid uuid,sender uuid,sent_at timestamptz) returns boolean
language sql stable security definer set search_path='' as $$
  select public.can_read_group_message(gid,sender) and sent_at>=app_private.group_chat_since(auth.uid(),gid)
$$;
revoke execute on function app_private.group_chat_since(uuid,uuid) from public,anon,authenticated;
revoke execute on function public.can_read_group_message_at(uuid,uuid,timestamptz) from public,anon;
grant execute on function public.can_read_group_message_at(uuid,uuid,timestamptz) to authenticated;
alter policy chat_read on public.messages using(public.can_read_group_message_at(group_id,author,created_at));

create or replace function app_private.messages_for(uid uuid,gid uuid,before_at timestamptz,before_id uuid) returns jsonb
language sql stable set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'author',x.author,'name',p.nickname,'text',x.body,
    'activityId',x.activity_id,'replyId',reply.id,'replyText',reply.body,'kind',x.kind,'createdAt',x.created_at)
    order by x.created_at,x.id),'[]'::jsonb)
  from (select * from public.messages where group_id=gid and created_at>=app_private.group_chat_since(uid,gid)
    and not app_private.pair_blocked(uid,author) and (before_at is null or (created_at,id)<(before_at,before_id))
    order by created_at desc,id desc limit 60) x
  left join public.profiles p on p.user_id=x.author
  left join public.messages reply on reply.id=x.reply_id and reply.created_at>=app_private.group_chat_since(uid,gid)
    and not app_private.pair_blocked(uid,reply.author)
  where public.can_read_group_chat(gid)
$$;

create or replace function app_private.group_card(uid uuid,gid uuid) returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('id',g.id,'name',g.name,'description',g.description,'creator',g.creator,
    'status',case when g.status not in ('DISBANDED','EXPIRED') and g.first_verified_at is null and g.deadline<=app_private.clock() then 'EXPIRED' else g.status end,
    'deadline',g.deadline,'activatedAt',g.activated_at,'canChat',app_private.open_group(gid),
    'memberCount',app_private.member_count(gid),
    'pendingCount',(select count(*) from public.group_invitations i where i.group_id=gid and i.status='PENDING'),
    'declinedCount',(select count(*) from public.group_invitations i where i.group_id=gid and i.status='DECLINED'),
    'latestMessage',(select x.body from public.messages x where x.group_id=gid and public.can_read_group_chat(gid)
      and x.created_at>=app_private.group_chat_since(uid,gid) and not app_private.pair_blocked(uid,x.author)
      order by x.created_at desc,x.id desc limit 1),
    'latestAt',(select x.created_at from public.messages x where x.group_id=gid and public.can_read_group_chat(gid)
      and x.created_at>=app_private.group_chat_since(uid,gid) and not app_private.pair_blocked(uid,x.author)
      order by x.created_at desc,x.id desc limit 1),
    'members',coalesce((select jsonb_agg(jsonb_build_object('id',p.user_id,'nickname',p.nickname) order by m.joined_at)
      from public.group_members m join public.profiles p using(user_id)
      where m.group_id=gid and m.left_at is null and app_private.journey_member_visible(uid,p.user_id,gid)),'[]'::jsonb),
    'unread',(select count(*) from public.messages x join public.group_members m on m.group_id=x.group_id and m.user_id=uid
      where x.group_id=gid and x.author is distinct from uid and not app_private.pair_blocked(uid,x.author) and x.created_at>coalesce(m.last_read_at,m.joined_at)))
  from public.groups g where g.id=gid and app_private.member(uid,gid)
$$;

create or replace function public.manage_memory_photo(actor uuid, mid uuid, photo uuid, operation text, consent boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $$
declare gid uuid; row app_private.memory_photos;
begin
  perform app_private.limit_action(actor,'memory_photo',30);
  if operation='delete' then
    update app_private.memory_photos set status='DELETED' where id=photo and owner_id=actor;
    return jsonb_build_object('allowed',found);
  end if;
  perform app_private.require_experience(actor,'memory_photos');
  perform app_private.require_experience(actor,'group_memories');
  if operation in ('list','reserve') then
    select group_id into gid from public.meetings where id=mid and verified_at is not null;
    if gid is null or not app_private.member(actor,gid) then raise exception '인증된 만남의 그룹 구성원만 이용할 수 있어요.'; end if;
    if operation='list' then
      return jsonb_build_object('canUpload',app_private.attended_verified(actor,mid) and not exists(
        select 1 from app_private.memory_photos where meeting_id=mid and owner_id=actor and status<>'DELETED'),
        'photos',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'mine',p.owner_id=actor,'shared',p.group_shared) order by p.created_at,p.id)
          from app_private.memory_photos p where p.meeting_id=mid and p.status='READY' and p.owner_id is not null
            and app_private.journey_member_visible(actor,p.owner_id,gid) and (p.group_shared or p.owner_id=actor)),'[]'::jsonb));
    end if;
    if consent is distinct from true or not app_private.attended_verified(actor,mid) then
      raise exception '본인 참석과 사진 속 인물의 공유 동의를 확인해 주세요.';
    end if;
    insert into app_private.memory_photos(meeting_id,owner_id) values(mid,actor)
      on conflict (meeting_id,owner_id) where status<>'DELETED' do nothing returning * into row;
    if row.id is null then raise exception '이 만남에는 한 사람당 한 장을 남길 수 있어요.'; end if;
    return jsonb_build_object('id',row.id);
  end if;
  select * into row from app_private.memory_photos where id=photo;
  select group_id into gid from public.meetings where id=row.meeting_id and verified_at is not null;
  if gid is null or row.owner_id is null or not app_private.active(row.owner_id) or not app_private.member(row.owner_id,gid)
    or not app_private.member(actor,gid) or app_private.discovery_blocked(actor,row.owner_id) then
    return jsonb_build_object('allowed',false);
  end if;
  if operation='publish' and row.owner_id=actor and row.status='PENDING' then
    update app_private.memory_photos set status='READY' where id=photo and status='PENDING';
    return jsonb_build_object('allowed',found);
  end if;
  if row.status='READY' and row.owner_id=actor and operation in ('withdraw','restore') then
    update app_private.memory_photos set group_shared=operation='restore' where id=photo and status='READY';
    return jsonb_build_object('allowed',found);
  end if;
  if row.status<>'READY' or (not row.group_shared and row.owner_id<>actor) or operation not in ('read','report')
    or (operation='report' and row.owner_id=actor) then return jsonb_build_object('allowed',false); end if;
  if operation='report' then
    insert into app_private.memory_photo_reports(photo_id,reporter) values(photo,actor) on conflict do nothing;
  end if;
  return jsonb_build_object('allowed',true);
end $$;

