create table app_private.v5_group_composition (
  group_id uuid primary key references public.groups on delete cascade,
  activated_at timestamptz not null,
  composition text not null check(composition in ('same','mixed','unknown'))
);
create index v5_group_composition_time on app_private.v5_group_composition(activated_at);
alter table app_private.v5_group_composition enable row level security;

create table app_private.v5_invitation_intensity (
  group_id uuid not null,
  invitee uuid not null,
  intensity smallint not null check(intensity between 0 and 3),
  primary key(group_id,invitee),
  foreign key(group_id,invitee) references public.group_invitations on delete cascade
);
alter table app_private.v5_invitation_intensity enable row level security;

create function app_private.v5_capture_group_composition() returns trigger
language plpgsql set search_path='' as $$
begin
  insert into app_private.v5_group_composition(group_id,activated_at,composition)
  select new.id,new.activated_at,case
    when count(*)<3 or bool_or(p.gender not in ('여성','남성')) then 'unknown'
    when count(distinct p.gender)=1 then 'same' else 'mixed' end
  from public.group_members m join public.profiles p on p.user_id=m.user_id
  where m.group_id=new.id and m.left_at is null
  on conflict(group_id) do nothing;
  return new;
end $$;

create trigger v5_group_composition after update of activated_at on public.groups for each row
  when (old.activated_at is null and new.activated_at is not null) execute function app_private.v5_capture_group_composition();

create function app_private.v5_capture_invite_intent() returns trigger
language plpgsql set search_path='' as $$
begin
  insert into app_private.v5_invitation_intensity values(new.group_id,new.invitee,
    coalesce((select i.intensity from app_private.meeting_intents i
      where i.user_id=new.invitee and i.scope in ('new','all') and i.ends_at>new.created_at),0));
  return new;
end $$;

create trigger v5_group_invite_intent after insert on public.group_invitations for each row
  execute function app_private.v5_capture_invite_intent();

-- Approximate to five percentage points and suppress rates with a small complementary cohort.
create function app_private.v5_rate(n bigint,total bigint) returns integer
language sql immutable set search_path='' as $$
  select case when least(n,total-n)>=20 then (5*round(20*n::numeric/total))::int end
$$;

create function public.v5_product_metrics(month_start date) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare starts timestamptz:=month_start::timestamp at time zone 'Asia/Seoul';
  period_end timestamptz:=(month_start+interval '1 month') at time zone 'Asia/Seoul'; summary jsonb;
begin
  if app_private.mock() then return '{}'::jsonb; end if;
  if month_start is null or extract(day from month_start)<>1 or period_end>app_private.clock() then
    raise exception '종료된 집계 월의 첫 날짜를 입력해 주세요.';
  end if;
  with audit as materialized (
    select actor,event from public.audit_logs where created_at>=starts and created_at<period_end
      and event in ('meeting_intent_set','same_gender_discovery_viewed','friend_discovery_viewed')
  ), discovery as (
    select count(distinct actor) total,count(distinct actor) filter(where event='same_gender_discovery_viewed') filtered
    from audit where event in ('same_gender_discovery_viewed','friend_discovery_viewed')
  ), formed as (
    select c.composition,g.first_verified_at,
      (select count(*) from public.meetings m where m.group_id=c.group_id and m.verified_at<period_end) as verified
    from app_private.v5_group_composition c join public.groups g on g.id=c.group_id
    where c.activated_at>=starts and c.activated_at<period_end
  ), exposed as (
    select e.intensity,count(*) total from app_private.discovery_exposure e
    where e.day>=month_start and e.day<(month_start+interval '1 month')::date group by e.intensity
  ), targeted as (
    select s.intensity,count(*) total,count(*) filter(where m.joined_at<period_end) accepted
    from public.group_invitations i join app_private.v5_invitation_intensity s using(group_id,invitee)
    left join public.group_members m on (m.group_id,m.user_id)=(i.group_id,i.invitee)
    where i.created_at>=starts and i.created_at<period_end group by s.intensity
  ), lightning as materialized (
    select m.id,m.host,exists(select 1 from public.audit_logs a
      where a.entity=m.id and a.event='lightning_accept' and a.created_at<period_end) formed
    from app_private.lightning_meetings m where m.created_at>=starts and m.created_at<period_end
  ), lightning_recipients as (
    select count(*) total,count(*) filter(where exists(select 1 from public.audit_logs a
      where (a.entity,a.actor)=(i.meeting_id,i.recipient) and a.event='lightning_accept' and a.created_at<period_end)) accepted
    from app_private.lightning_invitations i join lightning l on l.id=i.meeting_id
  ), lightning_repeat as (
    select count(*) uses from lightning group by host
  )
  select jsonb_build_object(
    'sameGenderFilterPct',(select app_private.v5_rate(filtered,total) from discovery),
    'sameGenderGroupPct',(select app_private.v5_rate(count(*) filter(where composition='same'),count(*)) from formed),
    'mixedGenderGroupPct',(select app_private.v5_rate(count(*) filter(where composition='mixed'),count(*)) from formed),
    'sameGenderFirstMeetingPct',(select app_private.v5_rate(count(*) filter(where first_verified_at<period_end),count(*)) from formed where composition='same'),
    'sameGenderRepeatPct',(select app_private.v5_rate(count(*) filter(where verified>=2),count(*)) from formed where composition='same' and verified>=1),
    'intentSetPct',app_private.v5_rate((select count(distinct a.actor) from audit a where a.event='meeting_intent_set' and app_private.active(a.actor)),
      (select count(*) from public.profiles p where app_private.active(p.user_id))),
    'intensity',(select jsonb_agg(jsonb_build_object('level',level,
      'exposurePct',app_private.v5_rate(coalesce(e.total,0),(select sum(total)::bigint from exposed)),
      'inviteSharePct',app_private.v5_rate(coalesce(i.total,0),(select sum(total)::bigint from targeted)),
      'inviteAcceptPct',app_private.v5_rate(i.accepted,i.total)) order by level)
      from generate_series(0,3) level left join exposed e on e.intensity=level left join targeted i on i.intensity=level),
    'lightningProposedPct',app_private.v5_rate((select count(*) from lightning_repeat),
      (select count(*) from public.profiles p where app_private.can_discover(p.user_id) and app_private.active(p.user_id))),
    'lightningInviteAcceptedPct',(select app_private.v5_rate(accepted,total) from lightning_recipients),
    'lightningFormedPct',(select app_private.v5_rate(count(*) filter(where formed),count(*)) from lightning),
    'lightningRepeatPct',(select app_private.v5_rate(count(*) filter(where uses>=2),count(*)) from lightning_repeat)
  ) into summary;
  return summary;
end $$;

revoke execute on function app_private.v5_capture_group_composition(),app_private.v5_capture_invite_intent(),app_private.v5_rate(bigint,bigint) from public,anon,authenticated;
revoke execute on function public.v5_product_metrics(date) from public,anon,authenticated;
grant execute on function public.v5_product_metrics(date) to service_role;
