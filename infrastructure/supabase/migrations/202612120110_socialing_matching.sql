create function app_private.socialing_legacy_preferences(person uuid,purpose_key text,ceiling int)
returns app_private.friend_group_queue language plpgsql stable set search_path='' as $$
declare q app_private.friend_group_queue;
begin
  select * into q from app_private.friend_group_queue where uid=person;
  q.uid:=person;
  q.min_age:=coalesce(q.min_age,19);
  q.max_age:=coalesce(q.max_age,99);
  q.km:=coalesce(q.km,15);
  -- The absolute intersection is enforced separately. The original score expects a common baseline.
  q.schedule:=array['WEEKEND'];
  q.occupation:=coalesce(q.occupation,'other');
  q.purpose:=case when purpose_key='dating' then 'friend' else purpose_key end;
  q.budget:=ceiling;
  return q;
end $$;

create function app_private.socialing_fit(a app_private.socialing_preferences,b app_private.socialing_preferences,purpose_key text)
returns numeric language sql stable set search_path='' as $$
  select app_private.friend_match_fit(
    app_private.socialing_legacy_preferences(a.uid,purpose_key,a.budget),
    app_private.socialing_legacy_preferences(b.uid,purpose_key,b.budget),app_private.age(a.uid),app_private.age(b.uid),
    extensions.st_distance(la.point,lb.point)/1000,
    (select count(*)::int from public.user_interests x join public.user_interests y using(interest_id)
      where x.user_id=a.uid and y.user_id=b.uid),la.region=lb.region)
  from public.user_locations la cross join public.user_locations lb
  where la.user_id=a.uid and lb.user_id=b.uid and app_private.socialing_pair_ok(a,b)
$$;

create function app_private.socialing_candidates(anchor app_private.socialing_units,t timestamptz)
returns table(units uuid[],composition text,windows tstzmultirange,score numeric) language sql stable set search_path='' as $$
  with recursive segment as materialized (
    select x.* from app_private.socialing_units x where x.state='WAITING' and x.expires_at>t
      and (x.activity,x.district,x.purpose)=(anchor.activity,anchor.district,anchor.purpose)
      and exists(select 1 from app_private.v7_venues v where v.enabled and v.area=x.district)
      and app_private.socialing_available(x.owner)
      and (not x.paired or app_private.socialing_available(x.partner) and app_private.socialing_safe_pair(x.owner,x.partner))
  ), head as materialized (
    select x.* from segment x where x.id<>anchor.id order by x.joined_at,x.id limit 8
  ), pool as materialized (
    select * from segment where id=anchor.id
    union all select * from head
    union all
    (select x.* from segment x where x.id<>anchor.id and not exists(select 1 from head h where h.id=x.id)
      order by ((x.joined_at,x.id)>=(anchor.joined_at,anchor.id)) desc,x.joined_at,x.id limit 7)
  ), eligible as materialized (
    select u.id,u.paired,count(p.uid)::int as people,
      case when u.paired then (array_agg(p.windows order by p.uid))[1]*(array_agg(p.windows order by p.uid))[2]
        else (array_agg(p.windows))[1] end as slots,
      array(select fmt from unnest(case when u.paired then array['2+2','2+1+1']
          else array['2+1+1','1+1+1+1'] end) fmt where not exists(
        select 1 from app_private.socialing_preferences x where x.unit=u.id and not fmt=any(x.formats))) as formats
    from pool u join app_private.socialing_preferences p on p.unit=u.id and p.version=u.version
    group by u.id,u.paired
    having count(p.uid)=case when u.paired then 2 else 1 end
  ), search(units,last,people,pairs,slots,formats) as (
    select array[e.id],null::uuid,e.people,e.paired::int,e.slots,e.formats from eligible e where e.id=anchor.id
    union all
    select s.units||e.id,e.id,s.people+e.people,s.pairs+e.paired::int,s.slots*e.slots,
      array(select f from unnest(s.formats) f where f=any(e.formats))
    from search s join eligible e on e.id<>anchor.id and (s.last is null or e.id>s.last)
    where s.people+e.people<=4 and s.slots && e.slots and s.formats && e.formats
  ), options as materialized (
    select s.units,f.format,
      app_private.socialing_common(s.slots,c.minutes,t+interval '12 hours') windows
    from search s cross join app_private.socialing_catalog() c
    cross join lateral (select case s.pairs when 2 then '2+2' when 1 then '2+1+1' else '1+1+1+1' end format) f
    where s.people=4 and c.id=anchor.activity and f.format=any(s.formats)
  ), participants as materialized (
    select p from pool u join app_private.socialing_preferences p on (p.unit,p.version)=(u.id,u.version)
  ), edge_inputs as materialized (
    -- Bound the inputs before running the eligibility and legacy scoring functions.
    select e.id src,other.id dst,a.p left_person,b.p right_person
    from eligible e join eligible other on other.id>e.id and e.slots && other.slots and e.formats && other.formats
    join participants a on (a.p).unit=e.id join participants b on (b.p).unit=other.id
  ), scored as materialized (
    select src,dst,app_private.socialing_fit(left_person,right_person,anchor.purpose) fit from edge_inputs
  ), edges as materialized (
    select src,dst,count(*) samples,count(fit) viable,min(fit) weakest,sum(fit) total,sum(fit*fit) squares
    from scored group by src,dst
  )
  select o.units,o.format,o.windows,min(e.weakest)*.50+sum(e.total)/sum(e.samples)*.45
      -sqrt(greatest(0,sum(e.squares)/sum(e.samples)-power(sum(e.total)/sum(e.samples),2)))*.05
    from options o cross join lateral unnest(o.units) a(src) cross join lateral unnest(o.units) b(dst)
    join edges e on (e.src,e.dst)=(a.src,b.dst)
    where o.windows<>'{}'
    group by o.units,o.format,o.windows
    having sum(e.viable)=case o.format when '2+2' then 4 when '2+1+1' then 5 else 6 end
$$;

create function app_private.socialing_match_batch() returns int
language plpgsql set search_path='' as $$
declare anchor app_private.socialing_units; chosen record; p app_private.socialing_preferences;
  q app_private.friend_group_queue; mid uuid; deadline timestamptz; last_agreement timestamptz;
  t timestamptz:=app_private.clock(); created int:=0;
begin
  perform app_private.lock_state();
  update app_private.socialing_units u set state='EXPIRED'
    where u.state in ('PENDING','ACCEPTED','WAITING') and u.expires_at<=t;
  update app_private.socialing_units u set state='CANCELLED'
    where u.state in ('PENDING','ACCEPTED','WAITING') and
      (not app_private.active(u.owner) or (u.partner is not null and
        (not app_private.active(u.partner) or not app_private.socialing_safe_pair(u.owner,u.partner))));
  delete from app_private.socialing_preferences p0 using app_private.socialing_units u
    where p0.unit=u.id and u.state in ('CANCELLED','DECLINED','EXPIRED');
  for anchor in
    with waiting as materialized (
      select u.* from app_private.socialing_units u where state='WAITING' and expires_at>t
    )
    (select * from waiting order by joined_at,id limit 24)
    union all
    (select * from waiting order by joined_at,id limit 12 offset
      (select 24+12*(floor(extract(epoch from t)/600)::bigint % greatest(1,ceil((count(*)-24)/12.0)::int)) from waiting))
  loop
    if not exists(select 1 from app_private.socialing_units u where u.id=anchor.id and u.state='WAITING') then continue; end if;
    select * into chosen from app_private.socialing_candidates(anchor,t) c
      order by (c.composition='2+2') desc,c.score desc,c.units limit 1;
    if not found then continue; end if;
    select min(lower(w)-interval '6 hours'),max(upper(w)-make_interval(mins=>c.minutes)-interval '2 hours')
      into deadline,last_agreement from unnest(chosen.windows) w
      cross join app_private.socialing_catalog() c where c.id=anchor.activity;
    deadline:=least(t+interval '24 hours',deadline);
    insert into app_private.friend_group_matches(activation_v113,expires_at) values(true,deadline) returning id into mid;
    insert into app_private.socialing_matches values(mid,chosen.units,anchor.activity,anchor.district,chosen.composition,chosen.windows,last_agreement);
    for p in select * from app_private.socialing_preferences sp where sp.unit=any(chosen.units) loop
      q:=app_private.socialing_legacy_preferences(p.uid,anchor.purpose,p.budget);
      insert into app_private.friend_group_queue(uid,state,match,joined_at,min_age,max_age,km,schedule,occupation,
        purpose,budget,share_basics,share_photo,receive,disclosure_at,respond_by)
      values (p.uid,'PROPOSED',mid,t,q.min_age,q.max_age,q.km,q.schedule,q.occupation,
        q.purpose,p.budget,true,true,false,t,deadline)
      on conflict(uid) do update set state='PROPOSED',match=mid,joined_at=t,schedule=excluded.schedule,
        purpose=excluded.purpose,budget=excluded.budget,share_basics=true,share_photo=true,receive=false,
        disclosure_at=t,respond_by=deadline,reminder_at=null,intro_seen='{}';
      insert into app_private.friend_group_offers values(mid,p.uid);
      perform app_private.notice(p.uid,'함께할 그룹을 찾았어요','공통 활동과 일정을 확인하고 참가 여부를 알려 주세요.','/my-group');
      perform app_private.event(p.uid,'friend_group_proposed',mid);
    end loop;
    update app_private.socialing_units set state='MATCHED' where id=any(chosen.units);
    perform app_private.event(null,'socialing_match_proposed',mid);
    created:=created+1;
  end loop;
  return created;
end $$;

alter function app_private.friend_match_ready(uuid) rename to friend_match_ready_before_socialing;
create function app_private.friend_match_ready(mid uuid) returns void
language plpgsql set search_path='' as $$
declare context app_private.socialing_matches; offer app_private.friend_group_matches;
  roster uuid[]; accepted int; gid uuid; person uuid; t timestamptz:=app_private.clock();
begin
  select * into context from app_private.socialing_matches where match=mid;
  if not found then perform app_private.friend_match_ready_before_socialing(mid); return; end if;
  select * into offer from app_private.friend_group_matches where id=mid and state='PROPOSED';
  if not found then return; end if;
  select array_agg(q.uid order by q.uid),count(*) filter(where q.state='ACCEPTED') into roster,accepted
    from app_private.friend_group_queue q where q.match=mid and app_private.friend_match_eligible(q);
  if cardinality(roster)=4 and t<offer.expires_at and not exists(
    select 1 from app_private.socialing_preferences a join app_private.socialing_preferences b on a.uid<b.uid
      where a.unit=any(context.units) and b.unit=any(context.units)
        and (not app_private.socialing_safe_pair(a.uid,b.uid)
          or a.unit<>b.unit and not app_private.socialing_pair_ok(a,b))
  ) then
    if accepted<4 then return; end if;
    insert into public.groups(name,description,status,created_at,activated_at)
      select c.label||' 소셜링','공통 활동과 실제 가능한 날짜가 맞는 친구들','ACTIVE',t,t
        from app_private.socialing_catalog() c where c.id=context.activity returning id into gid;
    insert into public.group_members(group_id,user_id,joined_at) select gid,uid,t from unnest(roster) u(uid);
    update app_private.friend_group_queue set state='ACTIVE',intro_seen='{}' where match=mid;
    update app_private.friend_group_matches set room=gid,state='ACTIVE' where id=mid;
    insert into app_private.friend_group_activities(id,room,system_template,title,venue,minutes,budget,cost_note,minimum,options)
      select gen_random_uuid(),gid,'meet',c.label,context.district||' · 투표 후 공개 장소 선택',c.minutes,0,
        '장소 이용료는 장소를 고를 때 확인해 주세요.',
        case when context.composition<>'1+1+1+1' then 4 else c.quorum end,
        array(select lower(w) from unnest(context.windows) w order by lower(w) limit 3)
      from app_private.socialing_catalog() c where c.id=context.activity;
    foreach person in array roster loop
      perform app_private.notice(person,'소셜링 그룹이 열렸어요','친구 소개를 확인하고 첫 만남을 정해요.','/group/'||gid);
      perform app_private.event(person,'friend_group_active',gid);
    end loop;
    perform app_private.event(null,'socialing_group_active',gid);
    return;
  end if;
  -- A declined or expired offer is closed as a whole. Members can explicitly start a new search.
  update app_private.friend_group_matches set state='CLOSED',expires_at=t where id=mid;
  for person in update app_private.friend_group_queue set state='IDLE',match=null where match=mid returning uid loop
    perform app_private.notice(person,'소셜링 제안이 종료됐어요','홈에서 새로운 소셜링을 시작할 수 있어요.','/socialing');
  end loop;
  perform app_private.event(null,'socialing_match_closed',mid);
end $$;

alter function app_private.friend_group_job() rename to friend_group_job_before_socialing;
create function app_private.friend_group_job() returns void language plpgsql set search_path='' as $$
begin
  perform app_private.friend_group_job_before_socialing();
  perform app_private.socialing_match_batch();
end $$;

-- Preserve the usual next-step policy inside the actual time remaining for this group.
create function app_private.socialing_engagement_cap() returns trigger language plpgsql set search_path='' as $$
declare context app_private.socialing_matches; first_slot timestamptz; required int;
begin
  select s.* into context from app_private.socialing_matches s
    join app_private.friend_group_matches m on m.id=s.match where m.room=new.room;
  if not found then return new; end if;
  if tg_op='INSERT' then
    select min(lower(w)) into first_slot from unnest(context.windows) w;
    select c.quorum into required from app_private.socialing_catalog() c where c.id=context.activity;
    new.original_deadline:=least(new.original_deadline,first_slot-interval '2 hours');
    new.max_extensions:=least(new.max_extensions,1);
    new.agreement_quorum:=case when context.composition<>'1+1+1+1' then 4 else required end;
    new.extension_quorum:=new.agreement_quorum;
    new.deadline:=new.original_deadline;
  end if;
  if new.state in ('TRIAL','EXTENDED') then
    new.deadline:=least(new.deadline,context.latest_agreement);
    new.next_check_at:=greatest(new.activated_at,least(new.next_check_at,new.deadline));
  end if;
  return new;
end $$;
create trigger socialing_engagement_cap before insert or update of deadline on app_private.friend_group_engagement
  for each row execute function app_private.socialing_engagement_cap();

create function app_private.socialing_activity_limits() returns trigger language plpgsql set search_path='' as $$
declare context app_private.socialing_matches; cost int; required int; min_minutes int;
begin
  if new.peer is not null then return new; end if;
  select s.* into context from app_private.socialing_matches s
    join app_private.friend_group_matches m on m.id=s.match where m.room=new.room;
  if not found then return new; end if;
  -- The old automatic candidates use relative time and unrelated activities.
  if new.system_template is not null and new.system_template<>'meet' then return null; end if;
  if not exists(select 1 from app_private.friend_group_engagement e where e.room=new.room
    and e.state in ('TRIAL','EXTENDED','ACTIVITY_AGREED')) then return new; end if;
  select min(p.budget) into cost from app_private.socialing_preferences p where p.unit=any(context.units);
  select c.quorum,c.minutes into required,min_minutes from app_private.socialing_catalog() c where c.id=context.activity;
  if new.budget>cost or new.minutes<min_minutes or exists(
    select 1 from unnest(new.options) slot
      where not context.windows @> tstzrange(slot,slot+make_interval(mins=>new.minutes),'[)')
  ) then raise exception '그룹의 공통 일정과 활동 시간, 예산을 확인해 주세요.'; end if;
  new.minimum:=greatest(new.minimum,case when context.composition<>'1+1+1+1' then 4 else required end);
  return new;
end $$;
create trigger socialing_activity_limits before insert on app_private.friend_group_activities
  for each row execute function app_private.socialing_activity_limits();

alter function public.friend_group(text,jsonb) set schema app_private;
alter function app_private.friend_group(text,jsonb) rename to friend_group_before_socialing;
create function public.friend_group(action text,body jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare who uuid:=auth.uid(); result jsonb; summary jsonb;
begin
  if action='join' then
    perform app_private.lock_state();
    if app_private.socialing_open(who) then raise exception '진행 중인 소셜링에서 조건을 확인해 주세요.'; end if;
  end if;
  result:=app_private.friend_group_before_socialing(action,body);
  if action not in ('status','accept','decline','review','extend','privacy') or jsonb_typeof(result)<>'object' then return result; end if;
  select jsonb_build_object('activity',c.label,'minutes',c.minutes,'district',s.district,'composition',s.composition,'quorum',case when s.composition<>'1+1+1+1' then 4 else c.quorum end,
    'windows',(select jsonb_agg(jsonb_build_object('start',lower(w),'end',upper(w)) order by lower(w)) from unnest(s.windows) w),
    'budget',(select min(p.budget) from app_private.socialing_preferences p where p.unit=any(s.units)))
  into summary from app_private.friend_group_queue q join app_private.socialing_matches s on s.match=q.match
    join app_private.socialing_catalog() c on c.id=s.activity where q.uid=who;
  return result||jsonb_build_object('socialing',summary);
end $$;

revoke all on function app_private.socialing_legacy_preferences(uuid,text,int),
  app_private.socialing_fit(app_private.socialing_preferences,app_private.socialing_preferences,text),
  app_private.socialing_candidates(app_private.socialing_units,timestamptz),app_private.socialing_match_batch(),
  app_private.friend_match_ready(uuid),app_private.friend_group_job(),app_private.socialing_engagement_cap(),
  app_private.socialing_activity_limits(),app_private.friend_group_before_socialing(text,jsonb),
  public.friend_group(text,jsonb) from public,anon,authenticated;
grant execute on function public.friend_group(text,jsonb) to authenticated;

alter function app_private.friend_commitment_open(uuid,app_private.friend_group_activities,int,text,uuid[],int)
  rename to friend_commitment_open_before_socialing;
create function app_private.friend_commitment_open(who uuid,a app_private.friend_group_activities,selected int,
  venue_id text,roster uuid[],required_minimum int) returns void
language plpgsql set search_path='' as $$
declare district text;
begin
  if a.peer is null then
    select s.district into district from app_private.socialing_matches s
      join app_private.friend_group_matches m on m.id=s.match
      join app_private.friend_group_engagement e on e.room=m.room
      where m.room=a.room and e.state in ('TRIAL','EXTENDED','ACTIVITY_AGREED');
    if found then
      if required_minimum<a.minimum or cardinality(roster)>4 then raise exception '활동에 필요한 인원을 확인해 주세요.'; end if;
      if not exists(select 1 from app_private.v7_venues v where v.enabled and v.id=venue_id and v.area=district) then
        raise exception '선택한 생활권의 등록된 공개 장소를 골라 주세요.';
      end if;
    end if;
  end if;
  perform app_private.friend_commitment_open_before_socialing(who,a,selected,venue_id,roster,required_minimum);
end $$;
revoke all on function app_private.friend_commitment_open(uuid,app_private.friend_group_activities,int,text,uuid[],int),
  app_private.friend_commitment_open_before_socialing(uuid,app_private.friend_group_activities,int,text,uuid[],int)
  from public,anon,authenticated;

alter function public.friend_commitment(text,jsonb) set schema app_private;
alter function app_private.friend_commitment(text,jsonb) rename to friend_commitment_before_socialing;
create function public.friend_commitment(action text,body jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare result jsonb; district text;
begin
  result:=app_private.friend_commitment_before_socialing(action,body);
  if action<>'venues' then return result; end if;
  select s.district into district from app_private.socialing_matches s
    join app_private.friend_group_matches m on m.id=s.match
    join app_private.friend_group_engagement e on e.room=m.room
    where m.room=(body->>'room')::uuid and e.state in ('TRIAL','EXTENDED','ACTIVITY_AGREED');
  if not found then return result; end if;
  return (select coalesce(jsonb_agg(v),'[]') from jsonb_array_elements(result) v where v->>'area'=district);
end $$;
revoke all on function public.friend_commitment(text,jsonb),app_private.friend_commitment_before_socialing(text,jsonb)
  from public,anon,authenticated;
grant execute on function public.friend_commitment(text,jsonb) to authenticated;
