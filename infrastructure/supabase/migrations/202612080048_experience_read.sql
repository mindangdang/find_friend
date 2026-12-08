create function app_private.experience_payment(cid uuid, who uuid) returns text
language sql stable set search_path='' as $$
  select coalesce((select state from app_private.experience_finance where cohort=cid and uid=who order by id desc limit 1),'NONE')
$$;

create function app_private.experience_state(m app_private.experience_members) returns text
language sql stable set search_path='' as $$
  select case when m.state='PAYMENT_PENDING' and m.hold_until<=app_private.clock() then 'EXPIRED' else m.state end
$$;

create function app_private.experience_public(c app_private.experience_cohorts) returns boolean
language sql stable set search_path='' as $$
  select c.kind='TRIAL' and c.status in ('RECRUITING','CLOSED','COMPLETED')
    and c.opens_at<=app_private.clock() and exists(select 1 from app_private.experience_programs p
      where p.id=c.program and (not p.fixture or app_private.mock()))
$$;

create function app_private.experience_pair(a uuid,b uuid) returns boolean
language sql stable set search_path='' as $$
  select a is not null and b is not null and a<>b and app_private.active(a) and app_private.active(b)
    and not app_private.discovery_blocked(a,b)
$$;

create function app_private.experience_mutual(sid uuid, stage text, a uuid,b uuid) returns boolean
language sql stable set search_path='' as $$
  select app_private.experience_pair(a,b) and exists(select 1 from app_private.experience_choices x
    join app_private.experience_choices y on (y.scope,y.phase,y.owner,y.peer)=(x.scope,x.phase,x.peer,x.owner)
    where (x.scope,x.phase,x.owner,x.peer)=(sid,stage,a,b))
$$;

create function app_private.experience_shared(sid uuid,a uuid,b uuid) returns boolean
language sql stable set search_path='' as $$
  select app_private.experience_pair(a,b) and exists(
    select 1 from app_private.experience_attendance x join app_private.experience_attendance y using(session)
    join app_private.experience_sessions s on s.id=x.session and s.ends_at<=app_private.clock()
    join app_private.experience_cohorts c on c.id=s.cohort and c.status<>'CANCELLED'
    join app_private.experience_programs p on p.id=c.program and (not p.fixture or app_private.mock())
    where x.session=sid and x.uid=a and y.uid=b and x.source='HOST' and y.source='HOST')
$$;

create function app_private.experience_preview(cid uuid, viewer uuid, who uuid) returns boolean
language sql stable set search_path='' as $$
  select app_private.experience_pair(viewer,who) and exists(
    select 1 from app_private.experience_cohorts c join app_private.experience_members m on m.cohort=c.id
    join app_private.experience_programs p on p.id=c.program and (not p.fixture or app_private.mock())
    where c.id=cid and m.uid=who and m.preview and m.agreed=c.version and m.state='CONFIRMED'
      and c.experiment<>'A' and (app_private.experience_public(c) or exists(
        select 1 from app_private.experience_members self where self.cohort=c.id and self.uid=viewer
          and self.state in ('OFFERED','WAITING_TERMS','PAYMENT_PENDING','CONFIRMED'))))
$$;

create function public.can_read_experience_photo(object_name text) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.profiles p join app_private.experience_members m on p.user_id=m.uid
    where p.photo_path=object_name and app_private.experience_preview(m.cohort,auth.uid(),m.uid))
$$;
revoke all on function public.can_read_experience_photo(text) from public,anon,authenticated;
grant execute on function public.can_read_experience_photo(text) to authenticated;
create policy experience_photo_read on storage.objects for select to authenticated
  using (bucket_id='profile-photos' and public.can_read_experience_photo(name));

create function app_private.experience_overlap(who uuid,starts timestamptz,finishes timestamptz,excluded uuid) returns boolean
language sql stable set search_path='' as $$
  select exists(select 1 from app_private.experience_members m
    join app_private.experience_cohorts c on c.id=m.cohort and c.status not in ('DRAFT','CANCELLED','COMPLETED')
    join app_private.experience_programs p on p.id=c.program and (not p.fixture or app_private.mock())
    join app_private.experience_sessions s on s.cohort=c.id
    where m.uid=who and m.state='CONFIRMED' and m.agreed=c.version and m.cohort is distinct from excluded
      and s.starts_at<finishes and s.ends_at>starts)
$$;

-- Feed experience bookings into the existing reciprocal guards for V7, regular and lightning meetings.
create or replace function app_private.v7_booking_overlaps(who uuid,starts timestamptz,finishes timestamptz,excluded uuid default null)
returns boolean language sql stable set search_path='' as $$
  select app_private.experience_overlap(who,starts,finishes,excluded) or exists(
    select 1 from app_private.v7_participants r join app_private.v7_proposals p on p.id=r.proposal_id
    where r.user_id=who and r.status='JOINED' and p.status='CONFIRMED' and p.id is distinct from excluded
      and p.starts_at<finishes and p.ends_at>starts)
$$;

create function app_private.experience_card(c app_private.experience_cohorts) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('id',c.id,'kind',c.kind,'status',c.status,'activity',p.activity,'title',p.title,
    'region',p.region,'price',c.price,'fixture',p.fixture,'opensAt',c.opens_at,'closesAt',c.closes_at,
    'startsAt',(select min(starts_at) from app_private.experience_sessions where cohort=c.id),
    'available',c.status='RECRUITING' and app_private.clock()>=c.opens_at and app_private.clock()<c.closes_at
      and c.capacity>(select count(*) from app_private.experience_members m where m.cohort=c.id
        and app_private.experience_state(m) in ('CONFIRMED','PAYMENT_PENDING','OFFERED','WAITING_TERMS')))
  from app_private.experience_programs p where p.id=c.program
$$;

create function app_private.experience_detail(c app_private.experience_cohorts, viewer uuid, operator boolean) returns jsonb
language sql stable set search_path='' as $$
  select app_private.experience_card(c)||jsonb_build_object(
    'description',p.description,'venue',p.venue,'instructor',p.instructor,'host',p.host,
    'difficulty',p.difficulty,'requirements',p.requirements,'policy',p.policy,'safety',p.safety,
    'minimum',c.minimum,'capacity',c.capacity,'version',c.version,'programVersion',p.version,'programId',p.id,
    'source',c.source,'cost',case when operator then c.cost end,'experiment',case when operator then c.experiment end,
    'announcement',c.announcement,'paymentNotice',case when operator or m.state='PAYMENT_PENDING'
      and m.hold_until>app_private.clock() and m.agreed=c.version then c.payment_notice end,
    'membership',case when m.uid is not null then jsonb_build_object('state',app_private.experience_state(m),
      'payment',app_private.experience_payment(c.id,viewer),'preview',m.preview,'agreed',m.agreed=c.version,
      'holdUntil',m.hold_until,'dependency',case when m.requires is not null then exists(
        select 1 from app_private.experience_members r where r.cohort=c.id and r.uid=m.requires
          and r.state='CONFIRMED' and r.agreed=c.version and app_private.experience_pair(viewer,r.uid)) end) end,
    'sessions',coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'startsAt',s.starts_at,'endsAt',s.ends_at,'agenda',s.agenda,
      'attendance',a.source,'ended',s.ends_at<=app_private.clock(),
      'checkInOpen',app_private.clock() between s.starts_at-interval '15 minutes' and s.ends_at+interval '1 hour') order by s.starts_at)
      from app_private.experience_sessions s left join app_private.experience_attendance a on a.session=s.id and a.uid=viewer
      where s.cohort=c.id),'[]'),
    'people',coalesce((select jsonb_agg(jsonb_build_object('id',q.user_id,'nickname',q.nickname,'photo',q.photo_path,
      'bio',q.bio,'selected',exists(select 1 from app_private.experience_choices x
        where (x.scope,x.phase,x.owner,x.peer)=(c.id,'BEFORE',viewer,q.user_id)),
      'mutual',app_private.experience_preview(c.id,q.user_id,viewer)
        and app_private.experience_mutual(c.id,'BEFORE',viewer,q.user_id)) order by q.nickname,q.user_id)
      from public.profiles q join app_private.experience_members r on r.uid=q.user_id and r.cohort=c.id
      where app_private.experience_preview(c.id,viewer,q.user_id)),'[]'))
  from app_private.experience_programs p left join app_private.experience_members m on m.cohort=c.id and m.uid=viewer
  where p.id=c.program
$$;

create function app_private.experience_after(sid uuid,viewer uuid) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('id',sid,
    'people',coalesce((select jsonb_agg(jsonb_build_object('id',p.user_id,'nickname',p.nickname,
      'selected',exists(select 1 from app_private.experience_choices x where (x.scope,x.phase,x.owner,x.peer)=(sid,'AFTER',viewer,p.user_id)),
      'mutual',app_private.experience_mutual(sid,'AFTER',viewer,p.user_id)) order by p.nickname)
      from app_private.experience_attendance a join public.profiles p on p.user_id=a.uid
      join app_private.experience_sessions s on s.id=a.session
      join app_private.experience_cohorts c on c.id=s.cohort
      join app_private.experience_members m on m.cohort=c.id and m.uid=p.user_id and m.preview
      where a.session=sid and c.experiment='C' and app_private.experience_shared(sid,viewer,p.user_id)),'[]'),
    'preference',(select to_jsonb(p)-array['session','uid'] from app_private.experience_followup_preferences p
      where p.session=sid and p.uid=viewer),
    'feedback',(select to_jsonb(f)-array['session','uid'] from app_private.experience_feedback f
      where f.session=sid and f.uid=viewer))
$$;

create function app_private.experience_dashboard(c app_private.experience_cohorts, viewer uuid) returns jsonb
language sql stable set search_path='' as $$
  select app_private.experience_detail(c,viewer,true)||jsonb_build_object(
    'roster',coalesce((select jsonb_agg(jsonb_build_object('id',m.uid,'nickname',p.nickname,
      'state',app_private.experience_state(m),'payment',app_private.experience_payment(c.id,m.uid),
      'attendance',coalesce((select jsonb_object_agg(a.session,a.source) from app_private.experience_attendance a
        join app_private.experience_sessions s on s.id=a.session and s.cohort=c.id where a.uid=m.uid),'{}'))
      order by p.nickname) from app_private.experience_members m join public.profiles p on p.user_id=m.uid where m.cohort=c.id),'[]'),
    'demand',coalesce((select jsonb_agg(jsonb_build_object('id',r.uid,'nickname',p.nickname,'region',p.region,
      'activity',r.activity,'from',r.available_from,'to',r.available_to,'budget',r.budget,'mode',r.mode,
      'partner',case when app_private.experience_mutual(r.session,'AFTER',r.uid,r.partner) then r.partner end)
      order by case when app_private.experience_mutual(r.session,'AFTER',r.uid,r.partner) then 0 else 1 end,r.uid)
      from app_private.experience_followup_preferences r join app_private.experience_sessions s on s.id=r.session
      join public.profiles p on p.user_id=r.uid
      where s.cohort=c.source and app_private.active(r.uid)
        and exists(select 1 from app_private.experience_attendance a where a.uid=r.uid and a.session=r.session and a.source='HOST')),'[]'),
    'metrics',jsonb_build_object(
      'members',(select count(*) from app_private.experience_members where cohort=c.id),
      'paid',(select count(distinct uid) from app_private.experience_finance where cohort=c.id and state='COLLECTED'),
      'paidAndAttended',(select count(distinct a.uid) from app_private.experience_attendance a
        join app_private.experience_sessions s on s.id=a.session where s.cohort=c.id and a.source='HOST'
        and exists(select 1 from app_private.experience_finance f where f.cohort=c.id and f.uid=a.uid and f.state='COLLECTED')),
      'attended',(select count(distinct a.uid) from app_private.experience_attendance a join app_private.experience_sessions s
        on s.id=a.session where s.cohort=c.id and a.source='HOST'),
      'feedback',(select count(*) from app_private.experience_feedback f join app_private.experience_sessions s on s.id=f.session where s.cohort=c.id),
      'activityScore',(select round(avg(f.activity),2) from app_private.experience_feedback f
        join app_private.experience_sessions s on s.id=f.session where s.cohort=c.id),
      'groupScore',(select round(avg(f.group_score),2) from app_private.experience_feedback f
        join app_private.experience_sessions s on s.id=f.session where s.cohort=c.id),
      'wouldReturnAlone',(select count(*) from app_private.experience_feedback f
        join app_private.experience_sessions s on s.id=f.session where s.cohort=c.id and f.would_return_alone),
      'paidFollowup',(select count(distinct f.uid) from app_private.experience_finance f
        join app_private.experience_cohorts child on child.id=f.cohort where child.source=c.id and f.state='COLLECTED'),
      'independentRetries',(select count(distinct e.actor) from app_private.experience_events e
        where e.cohort=c.id and e.event='independent'),
      'collectedAmount',(select coalesce(sum(amount),0) from app_private.experience_finance where cohort=c.id and state='COLLECTED'),
      'refundedAmount',(select coalesce(sum(amount),0) from app_private.experience_finance where cohort=c.id and state='REFUNDED'),
      'net',(select coalesce(sum(case when state='COLLECTED' then amount else -amount end)
        filter(where state in ('COLLECTED','REFUNDED')),0)-c.cost from app_private.experience_finance where cohort=c.id)),
    'audit',coalesce((select jsonb_agg(jsonb_build_object('event',x.event,'at',x.created_at) order by x.id desc)
      from (select * from app_private.experience_events e where e.cohort=c.id order by e.id desc limit 25) x),'[]'))
$$;

create function public.experience_query(action text,body jsonb default '{}') returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare who uuid:=auth.uid(); cid uuid:=(body->>'id')::uuid; c app_private.experience_cohorts;
  s app_private.experience_sessions; ops boolean:=coalesce(app_private.is_admin(who) and app_private.active(who),false);
begin
  if length(body::text)>500 then raise exception '요청을 확인해 주세요.'; end if;
  if action='catalog' then
    return coalesce((select jsonb_agg(app_private.experience_card(x) order by x.closes_at)
      from (select * from app_private.experience_cohorts c0 where app_private.experience_public(c0)
        and c0.status='RECRUITING' and c0.closes_at>app_private.clock()
        order by c0.closes_at limit 30) x),'[]');
  end if;
  if action='detail' then
    select * into c from app_private.experience_cohorts where id=cid;
    if not found or not coalesce(app_private.experience_public(c) or (app_private.active(who) and exists(
      select 1 from app_private.experience_members where cohort=c.id and uid=who
        and exists(select 1 from app_private.experience_programs p where p.id=c.program and (not p.fixture or app_private.mock())))),false) then return null; end if;
    return app_private.experience_detail(c,case when app_private.active(who) then who end,false);
  end if;
  if who is null or app_private.active(who) is distinct from true then raise exception '가입 및 인증을 완료해 주세요.'; end if;
  if action='mine' then
    return coalesce((select jsonb_agg(app_private.experience_card(c0)||jsonb_build_object('membershipState',
      app_private.experience_state(m)) order by c0.closes_at desc) from (select * from app_private.experience_members
      where uid=who order by cohort limit 100) m join app_private.experience_cohorts c0 on c0.id=m.cohort
      join app_private.experience_programs p on p.id=c0.program and (not p.fixture or app_private.mock())),'[]');
  elsif action='after' then
    select x.* into s from app_private.experience_sessions x join app_private.experience_cohorts c0 on c0.id=x.cohort
      join app_private.experience_programs p on p.id=c0.program and (not p.fixture or app_private.mock()) where x.id=cid;
    if not found or s.ends_at>app_private.clock() or not exists(select 1 from app_private.experience_attendance
      where session=s.id and uid=who and source='HOST') then raise exception '진행자가 참석을 확인한 후에 열려요.'; end if;
    return app_private.experience_after(s.id,who);
  elsif action='ops_list' and ops then
    return coalesce((select jsonb_agg(app_private.experience_card(x) order by x.opens_at desc)
      from (select c0.* from app_private.experience_cohorts c0 join app_private.experience_programs p on p.id=c0.program
        where not p.fixture or app_private.mock() order by c0.opens_at desc limit 60) x),'[]');
  elsif action='ops_detail' and ops then
    select c0.* into c from app_private.experience_cohorts c0 join app_private.experience_programs p on p.id=c0.program
      where c0.id=cid and (not p.fixture or app_private.mock());
    if not found then return null; end if;
    return app_private.experience_dashboard(c,who);
  end if;
  raise exception '프로그램을 조회할 권한이 없어요.';
end $$;

revoke all on function public.experience_query(text,jsonb) from public,anon,authenticated;
grant execute on function public.experience_query(text,jsonb) to anon,authenticated;
