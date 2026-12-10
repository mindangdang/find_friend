-- Existing activities retain their proposer and their previous terms. A system row has no proposer.
alter table app_private.friend_group_activities
  alter column proposer drop not null,
  add column system_template text references app_private.intent_activities,
  drop constraint friend_group_activities_check1,
  add constraint friend_activity_proposer_or_system check(
    (system_template is null and proposer is not null and proposer is distinct from peer) or
    (system_template is not null and proposer is null and peer is null)
  );
create unique index friend_first_activity_template
  on app_private.friend_group_activities(room,system_template) where system_template is not null;
create unique index friend_first_activity_selected
  on app_private.friend_group_activities(room)
  where system_template is not null and chosen is not null and state<>'CANCELLED';

create function app_private.friend_first_activity_seed() returns trigger
language plpgsql set search_path='' as $$
declare created_count int;
begin
  -- Only the activation transaction can create the original shared candidate set.
  with roster as materialized (
    select q, l.region, l.point from app_private.friend_group_queue q
    join public.user_locations l on l.user_id=q.uid where q.match=new.id
  ), signals as (
    select array(select i from roster r cross join lateral unnest(app_private.friend_match_interests(r.q)) i
      group by i having count(distinct (r.q).uid)>=3) interests,
      array(select (r.q).purpose from roster r group by (r.q).purpose having count(*)>=3) purposes,
      array(select s from roster r cross join lateral unnest((r.q).schedule) s
        group by s having count(distinct (r.q).uid)=(select count(*) from roster)) schedule,
      (select count(*)>=3 from roster where (q).budget<=10000) low_budget,
      (select percentile_disc(.5) within group (order by (q).budget) from roster) typical_budget,
      coalesce((select l.region from roster l where l.region ~ '^[가-힣]{1,12}[구동읍면시군]$'
        order by (select count(*) from roster r where r.region=l.region) desc,
          (select max(extensions.st_distance(l.point,r.point)) from roster r),l.region limit 1),'공통 생활권') area
  ), ranked_templates as (
    -- Reuse the planning template weights and prefer cost estimates within the typical group budget.
    select t.*,row_number() over(order by
      (t.interests && s.interests)::int*4+(t.purpose=any(s.purposes))::int*2
        +(s.low_budget and t.budget=0)::int-(t.budget>coalesce(s.typical_budget,0))::int desc,
      t.budget,t.rank) position,s.area
    from (values
      ('cafe-study','카페 공부','카페',90,5000,'음료비 예상 · 실제 금액은 방문 전 확인',array['coffee','book'],'study',1),
      ('meal','같이 식사하기','식당',60,10000,'식비 예상 · 실제 금액은 방문 전 확인',array['food'],'friend',2),
      ('walk','산책','산책로',45,0,'',array['walk','photo'],'friend',3),
      ('running','러닝','공원',60,0,'',array['run'],'exercise',4),
      ('badminton','배드민턴','체육시설',90,5000,'시설·장비 비용 예상 · 예약 조건 확인 필요','{}','exercise',5),
      ('board-games','보드게임','보드게임 매장',120,8000,'장소 이용료 예상 · 예약 조건 확인 필요',array['game'],'hobby',6)
    ) t(template,title,venue,minutes,budget,cost,interests,purpose,rank)
    join app_private.intent_activities a on a.id=t.template and a.active cross join signals s
  ), slots as (
    select d.day+make_interval(hours=>v.hour) local_start
    from generate_series(date_trunc('day',app_private.clock() at time zone 'Asia/Seoul'),
      date_trunc('day',app_private.clock() at time zone 'Asia/Seoul')+interval '13 days',interval '1 day') d(day)
    cross join (values ('WEEKDAY_MORNING',9),('WEEKDAY_LUNCH',11),('WEEKDAY_AFTERNOON',14),
      ('WEEKDAY_EVENING',18),('WEEKEND',14)) v(slot,hour)
    cross join signals s
    where v.slot=any(s.schedule) and (v.slot='WEEKEND')=(extract(isodow from d.day) in (6,7))
  ), dates as (
    select row_number() over(order by local_start) position,local_start at time zone 'Asia/Seoul' starts
    from slots where local_start at time zone 'Asia/Seoul'>app_private.clock()+interval '12 hours'
    order by local_start limit 3
  )
  insert into app_private.friend_group_activities(id,room,system_template,title,venue,minutes,budget,cost_note,minimum,options,deposit_required)
  select gen_random_uuid(),new.room,t.template,t.title,t.area||' · '||t.venue||' (최종 장소 선택 필요)',
    t.minutes,t.budget,t.cost,3,array[d.starts],true
  from ranked_templates t join dates d using(position)
  on conflict(room,system_template) where system_template is not null do nothing;
  get diagnostics created_count=row_count;
  if created_count>0 then
    perform app_private.event(null,'friend_group_first_activity_recommended',new.room);
    insert into public.notifications(user_id,title,body,path,created_at)
    select q.uid,'첫 활동 후보를 골라 보세요','소개를 확인한 뒤 채팅에서 가능한 활동을 선택할 수 있어요.',
      '/group/'||new.room,app_private.clock()
    from app_private.friend_group_queue q where q.match=new.id;
  end if;
  return new;
end $$;

create trigger friend_first_activity_on_activation after update of state on app_private.friend_group_matches
  for each row when (old.state='PROPOSED' and new.state='ACTIVE' and new.activation_v113)
  execute function app_private.friend_first_activity_seed();

create or replace function app_private.friend_activity_visible(a app_private.friend_group_activities,who uuid) returns boolean
language sql stable set search_path='' as $$
  select app_private.friend_room(who,a.room) and
    (a.system_template is not null or a.proposer=who or app_private.friend_room_pair(who,a.proposer,a.room)) and
    (a.peer is null or (who in (a.proposer,a.peer) and app_private.friend_pair_contact(a.proposer,a.peer,a.room))) and
    (not a.deposit_required or a.chosen is not null or app_private.friend_intro_complete(who,a.room))
$$;

alter function app_private.friend_activity_view(app_private.friend_group_activities,uuid) rename to friend_activity_view_before_activation;
create function app_private.friend_activity_view(a app_private.friend_group_activities,who uuid) returns jsonb
language sql stable set search_path='' as $$
  select app_private.friend_activity_view_before_activation(a,who)||jsonb_build_object(
    'mine',coalesce(a.proposer=who,false),'system',a.system_template is not null,
    'depositRequired',a.deposit_required,'commitmentStarted',a.chosen is not null and a.deposit_required)
$$;

alter function public.friend_activity(text,jsonb) set schema app_private;
alter function app_private.friend_activity(text,jsonb) rename to friend_activity_before_activation;
create function public.friend_activity(action text,body jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare who uuid:=auth.uid(); gid uuid:=(body->>'room')::uuid; aid uuid:=(body->>'id')::uuid;
  a app_private.friend_group_activities; selected int; picks int[]; roster uuid[]; participant uuid;
  starts timestamptz; required_minimum int;
begin
  if not app_private.friend_room(who,gid) then raise exception '내 친구 그룹에서 확인해 주세요.'; end if;
  if jsonb_typeof(body) is distinct from 'object' or length(body::text)>2000 then raise exception '활동 정보를 확인해 주세요.'; end if;
  if action not in ('list','suggest') then perform app_private.lock_state(); end if;
  if not app_private.friend_intro_complete(who,gid) then raise exception '그룹원 소개를 먼저 확인해 주세요.'; end if;

  if action='list' then
    return coalesce((select jsonb_agg(app_private.friend_activity_view(v,who)
        order by (v.system_template is null),v.created_at desc,v.options[1],v.id)
      from (select * from app_private.friend_group_activities x where x.room=gid
        and app_private.friend_activity_visible(x,who)
        order by (x.system_template is null),x.created_at desc,x.options[1],x.id limit 30) v),'[]');
  end if;
  if action not in ('vote','confirm','withdraw','cancel') then
    return app_private.friend_activity_before_activation(action,body);
  end if;

  select * into a from app_private.friend_group_activities x where x.id=aid and x.room=gid;
  if not found or not app_private.friend_activity_visible(a,who) then raise exception '확인할 수 없는 활동이에요.'; end if;
  if not a.deposit_required then return app_private.friend_activity_before_activation(action,body); end if;
  if action in ('withdraw','cancel') and a.chosen is not null then
    raise exception '약속 상세에서 참여 철회 또는 취소를 진행해 주세요.';
  end if;
  if a.state<>'VOTING' or a.chosen is not null then raise exception '현재 활동 상태를 다시 확인해 주세요.'; end if;
  if a.system_template is not null and exists(
    select 1 from app_private.friend_group_activities x where x.room=gid and x.id<>aid
      and x.system_template is not null and x.chosen is not null and x.state<>'CANCELLED'
  ) then raise exception '이미 선택한 첫 활동의 참가 상태를 확인해 주세요.'; end if;

  if action='vote' and a.system_template is not null then
    if body->'choices' is distinct from '[]'::jsonb and body->'choices' is distinct from '[1]'::jsonb then
      raise exception '참여 가능한 시간을 선택해 주세요.';
    end if;
    if a.options[1]<=app_private.clock() then raise exception '지난 활동 후보예요.'; end if;
    perform app_private.limit_action(who,'friend_group_activity',30);
    picks:=case when body->'choices'='[1]'::jsonb then array[1] else '{}'::int[] end;
    insert into app_private.friend_group_ballots(activity,uid,choices) values(aid,who,picks)
      on conflict(activity,uid) do update set choices=excluded.choices;
    if cardinality(picks)>0 then
      perform app_private.friend_points_record(who,'vote','first-activity-vote:'||gid,aid,gid);
      if not exists(select 1 from public.audit_logs l where l.event='friend_group_first_activity_voted'
        and l.actor=who and l.entity=gid) then
        perform app_private.event(who,'friend_group_first_activity_voted',gid);
      end if;
      if not a.quorum_notified and (select count(*) from app_private.friend_group_ballots b
        where b.activity=aid and 1=any(b.choices) and app_private.friend_activity_visible(a,b.uid)
          and (b.uid=who or app_private.friend_room_pair(who,b.uid,gid)))>=a.minimum then
        update app_private.friend_group_activities set quorum_notified=true where id=aid;
        for participant in select b.uid from app_private.friend_group_ballots b where b.activity=aid and 1=any(b.choices)
          and app_private.friend_activity_visible(a,b.uid) and (b.uid=who or app_private.friend_room_pair(who,b.uid,gid))
        loop
          perform app_private.notice(participant,'첫 활동의 장소를 정할 수 있어요','참여 가능한 사람과 만나기 좋은 장소를 정해 주세요.',
            '/my-group?activity='||aid);
        end loop;
      end if;
    end if;
    return 'true';
  end if;
  if action<>'confirm' then return app_private.friend_activity_before_activation(action,body); end if;
  perform app_private.limit_action(who,'friend_group_activity',30);
  if a.system_template is null and a.proposer is distinct from who then raise exception '제안자가 시간과 장소를 확정해 주세요.'; end if;
  selected:=(body->>'option')::int;
  starts:=a.options[selected];
  if starts is null or starts<=app_private.clock() then raise exception '아직 참여할 수 있는 시간을 선택해 주세요.'; end if;
  select array_agg(b.uid order by b.uid) into roster from app_private.friend_group_ballots b
    where b.activity=aid and selected=any(b.choices) and app_private.friend_activity_visible(a,b.uid)
      and app_private.friend_intro_complete(b.uid,gid) and (b.uid=who or app_private.friend_room_pair(who,b.uid,gid));
  required_minimum:=a.minimum;
  -- Exactly two eligible voters may opt into a two-person meeting. Everyone still consents to the final terms individually.
  if a.system_template is not null and cardinality(roster)=2 and body->'twoPerson'='true'::jsonb then required_minimum:=2; end if;
  if coalesce(cardinality(roster),0)<required_minimum or not (who=any(roster)) or exists(
    select 1 from unnest(roster) p cross join unnest(roster) q where p<q and not app_private.friend_room_pair(p,q,gid)
  ) then raise exception '최소 인원 모두의 참여 의사가 필요해요.'; end if;
  perform app_private.friend_commitment_open(who,a,selected,body->>'venueId',roster,required_minimum);
  return 'true';
exception when invalid_text_representation or not_null_violation or check_violation or invalid_datetime_format then
  raise exception '활동 이름, 장소, 인원, 비용과 시간을 확인해 주세요.';
end $$;

alter function public.friend_program(text,jsonb) set schema app_private;
alter function app_private.friend_program(text,jsonb) rename to friend_program_before_activation;
create function public.friend_program(action text,body jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare gid uuid:=(body->>'room')::uuid;
begin
  if action='rooms' then
    return coalesce((select jsonb_agg(room) from jsonb_array_elements(app_private.friend_program_before_activation(action,body)) as v(room)
      where app_private.friend_intro_complete(auth.uid(),(room->>'room')::uuid)),'[]');
  end if;
  if action in ('share','select','unselect') then perform app_private.lock_state(); end if;
  if action in ('share','select','unselect','recommend','list') and not app_private.friend_intro_complete(auth.uid(),gid) then
    raise exception '그룹원 소개를 먼저 확인해 주세요.';
  end if;
  return app_private.friend_program_before_activation(action,body);
end $$;

revoke all on function app_private.friend_first_activity_seed(),
  app_private.friend_activity_view(app_private.friend_group_activities,uuid),
  app_private.friend_activity_before_activation(text,jsonb),app_private.friend_program_before_activation(text,jsonb),
  public.friend_activity(text,jsonb),public.friend_program(text,jsonb) from public,anon,authenticated;
grant execute on function public.friend_activity(text,jsonb),public.friend_program(text,jsonb) to authenticated;
