create table app_private.lifestyle_fields (
  user_id uuid not null references public.profiles on delete cascade,
  field text not null,
  value text not null,
  shared boolean not null default false,
  primary key(user_id,field),
  check (case field
    when 'drink' then value in ('never','sometimes','often')
    when 'smoke' then value in ('no','yes')
    when 'schedule' then value in ('weekdayAM','weekdayPM','weekdayEvening','weekendAM','weekendPM','weekendEvening')
    when 'budget' then value in ('under10','10to30','30to50','over50')
    when 'setting' then value in ('indoors','outdoors','both')
    when 'planning' then value in ('planned','spontaneous','both')
    else false end)
);
alter table app_private.lifestyle_fields enable row level security;
revoke all on app_private.lifestyle_fields from public,anon,authenticated;

create function app_private.lifestyle_public(viewer uuid,target uuid) returns jsonb
language sql stable set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('key',p.field,'value',p.value,
    'common',coalesce(v.value=p.value,false)) order by (v.value=p.value) desc nulls last,p.field),'[]'::jsonb)
  from app_private.lifestyle_fields p
  left join app_private.lifestyle_fields v on v.user_id=viewer and v.field=p.field
  where viewer=auth.uid() and public.can_read_profile(target) and p.user_id=target and p.shared
$$;

create function app_private.verified_trust(uid uuid) returns jsonb
language sql stable set search_path='' as $$
  with outcomes as materialized (
    select m.id,m.group_id,m.version,m.starts_at,
      m.verified_at is not null and c.status='CHECKED_IN' and p.state='CHECKED_IN' as attended,
      p.state='NO_SHOW' and d.status='FORFEITED' as missed
    from public.meeting_participants p
    join public.meetings m on (m.id,m.version)=(p.meeting_id,p.version)
    left join public.meeting_checkins c on (c.meeting_id,c.version,c.user_id)=(m.id,m.version,uid)
    left join public.deposits d on (d.meeting_id,d.version,d.user_id)=(m.id,m.version,uid)
    where p.user_id=uid and m.status in ('VERIFIED','CLOSED') and m.closed_at is not null
      and d.status is distinct from 'UNDER_REVIEW' and d.status is distinct from 'REFUND_PENDING'
      and not exists(select 1 from public.disputes where deposit_id=d.id and status='OPEN')
  ), attended as materialized (select * from outcomes where attended),
  repeated as (
    select newer.id from attended newer
    where exists(
      select 1 from attended older
      join public.meeting_checkins prev on (prev.meeting_id,prev.version)=(older.id,older.version) and prev.status='CHECKED_IN'
      join public.meeting_checkins next on (next.meeting_id,next.version,next.user_id)=(newer.id,newer.version,prev.user_id)
        and next.status='CHECKED_IN'
      join public.meeting_participants op on (op.meeting_id,op.version,op.user_id)=(prev.meeting_id,prev.version,prev.user_id)
      join public.meeting_participants np on (np.meeting_id,np.version,np.user_id)=(next.meeting_id,next.version,next.user_id)
      where older.id<>newer.id and older.starts_at<newer.starts_at and prev.user_id<>uid
        and op.state='CHECKED_IN' and np.state='CHECKED_IN')
  )
  select jsonb_build_object('identity',app_private.active(uid),'face',app_private.active(uid),
    'meetings',count(*) filter(where attended),'repeats',(select count(*) from repeated),
    'recent',coalesce(bool_or(attended and starts_at>app_private.clock()-interval '30 days'),false),
    'rate',case when count(*) filter(where attended or missed)>=5
      then round(100.0*count(*) filter(where attended)/count(*) filter(where attended or missed))::int end)
  from outcomes
$$;

create function public.social_profile(action text,body jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); target uuid; selected_field text:=body->>'key'; selected_value text:=body->>'value';
  take_count int; skip_count int;
begin
  if uid is null or not app_private.active(uid) then raise exception '가입 및 인증을 완료해 주세요.'; end if;
  if length(body::text)>500 then raise exception '입력 항목을 확인해 주세요.'; end if;
  if action='set_lifestyle' then
    perform app_private.limit_action(uid,'lifestyle_write',24);
    if selected_field is null or selected_field not in ('drink','smoke','schedule','budget','setting','planning') then
      raise exception '생활 패턴 항목을 확인해 주세요.';
    end if;
    if selected_value is null then
      delete from app_private.lifestyle_fields where user_id=uid and field=selected_field;
    else
      if jsonb_typeof(body->'public') is distinct from 'boolean' then raise exception '공개 범위를 선택해 주세요.'; end if;
      insert into app_private.lifestyle_fields(user_id,field,value,shared)
      values(uid,selected_field,selected_value,(body->>'public')::boolean)
      on conflict(user_id,field) do update set value=excluded.value,shared=excluded.shared;
    end if;
    action:='mine';
  end if;
  if action='mine' then
    return jsonb_build_object('lifestyle',coalesce((select jsonb_agg(jsonb_build_object('key',field,
      'value',value,'public',shared) order by field) from app_private.lifestyle_fields where user_id=uid),'[]'),
      'trust',app_private.verified_trust(uid));
  end if;
  if action is null or action not in ('view','wishlist') then raise exception '지원하지 않는 요청이에요.'; end if;
  perform app_private.limit_action(uid,'social_profile_read',80);
  target:=(body->>'id')::uuid;
  if target is null or not public.can_read_profile(target) then return null; end if;
  if action='view' then
    return jsonb_build_object('lifestyle',app_private.lifestyle_public(uid,target),'trust',app_private.verified_trust(target));
  end if;
  take_count:=case when body->'full'='true'::jsonb then 12 else 3 end;
  skip_count:=coalesce((body->>'offset')::int,0);
  if skip_count not between 0 and 480 then raise exception '검색 범위를 확인해 주세요.'; end if;
  return (with items as materialized (
    select a.id,a.title,a.kind,s.created_at as saved_at,(v.user_id is not null) as common
    from app_private.activity_saves s join app_private.activities a on a.id=s.activity_id
    left join app_private.activity_saves v on v.user_id=uid and v.activity_id=s.activity_id
    where s.user_id=target and s.public_interest and app_private.experience_enabled('activities')
      and app_private.activity_visible(a)
    order by common desc,s.created_at desc,a.id limit take_count+1 offset skip_count
  )
  select jsonb_build_object('items',coalesce((select jsonb_agg(to_jsonb(p)-'saved_at'
    order by p.common desc,p.saved_at desc,p.id) from (select * from items limit take_count) p),'[]'),
    'nextOffset',case when (select count(*) from items)>take_count and skip_count<480 then skip_count+take_count end));
end $$;

revoke execute on function app_private.lifestyle_public(uuid,uuid),app_private.verified_trust(uuid)
  from public,anon,authenticated;
revoke execute on function public.social_profile(text,jsonb) from public,anon;
grant execute on function public.social_profile(text,jsonb) to authenticated;
