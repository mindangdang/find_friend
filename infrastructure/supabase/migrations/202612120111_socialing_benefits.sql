-- Supplier approval and visits continue to come from the existing provider and check-in models.
create table app_private.socialing_benefits (
  id uuid primary key default gen_random_uuid(),
  partner uuid not null references app_private.v82_partners,
  venue text not null references app_private.v7_venues,
  activity text not null,
  title text not null check(length(btrim(title)) between 3 and 80),
  terms text not null check(length(btrim(terms)) between 3 and 400),
  kind text not null check(kind in ('VISIT','BOOKING','FEE','EXTRA','OFF_PEAK','PACKAGE')),
  normal_price int not null check(normal_price between 0 and 200000),
  final_price int not null check(final_price between 0 and normal_price),
  applies tstzrange not null check(not isempty(applies) and not lower_inf(applies) and not upper_inf(applies)),
  expires_at timestamptz not null check(expires_at>=upper(applies)),
  minimum int not null check(minimum between 2 and 4),
  maximum int not null check(maximum between minimum and 4),
  capacity int not null check(capacity between 1 and 10000),
  enabled boolean not null default false,
  fixture boolean not null,
  created_at timestamptz not null default app_private.clock()
);
create index socialing_benefit_catalog on app_private.socialing_benefits(activity,venue) where enabled;

create table app_private.socialing_benefit_claims (
  benefit uuid references app_private.socialing_benefits,
  room uuid references public.groups on delete set null,
  proposal uuid references app_private.v7_proposals on delete set null,
  version int not null,
  owner uuid references public.profiles on delete set null,
  code text not null unique default encode(extensions.gen_random_bytes(16),'hex'),
  claimed_at timestamptz not null default app_private.clock(),
  used_at timestamptz,
  used_by uuid references public.profiles on delete set null,
  primary key(benefit,code),
  unique(benefit,proposal,version)
);
alter table app_private.socialing_benefits enable row level security;
alter table app_private.socialing_benefit_claims enable row level security;
revoke all on app_private.socialing_benefits,app_private.socialing_benefit_claims from public,anon,authenticated;

create function app_private.socialing_benefit_active(b app_private.socialing_benefits) returns boolean
language sql stable set search_path='' as $$
  select b.enabled and b.expires_at>app_private.clock() and b.fixture=app_private.mock()
    and app_private.v82_partner_public(b.partner)
    and exists(select 1 from app_private.v7_venues v where v.id=b.venue and v.enabled)
$$;

create function app_private.socialing_benefit_roster(pid uuid,revision int,gid uuid,visited boolean) returns int
language sql stable set search_path='' as $$
  with roster as (
    select p.user_id from app_private.v7_participants p
      where p.proposal_id=pid and p.status='JOINED' and p.consent_version=revision
        and app_private.active(p.user_id) and app_private.member(p.user_id,gid)
        and (not visited or p.checked_at is not null)
  )
  select case when exists(select 1 from roster a join roster b on a.user_id<b.user_id where
    not app_private.socialing_safe_pair(a.user_id,b.user_id))
    then 0 else (select count(*)::int from roster) end
$$;

create function public.socialing_benefits(action text,body jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare who uuid:=auth.uid(); gid uuid:=(body->>'room')::uuid; bid uuid:=(body->>'id')::uuid;
  pid uuid:=(body->>'proposal')::uuid; context app_private.socialing_matches;
  item app_private.socialing_benefits; claim app_private.socialing_benefit_claims; p app_private.v7_proposals;
  cap int; count_valid int; t timestamptz:=app_private.clock();
begin
  if not app_private.active(who) or jsonb_typeof(body) is distinct from 'object' or length(body::text)>2500 then
    raise exception '혜택 요청을 확인해 주세요.';
  end if;
  if action='list' then
    if not app_private.friend_room(who,gid) or not app_private.friend_intro_complete(who,gid) then return '[]'; end if;
    select s.* into context from app_private.socialing_matches s join app_private.friend_group_matches m on m.id=s.match where m.room=gid;
    if not found then return '[]'; end if;
    return (select coalesce(jsonb_agg(jsonb_build_object('id',b.id,'title',b.title,'terms',b.terms,'type',b.kind,
      'provider',v.name,'venue',l.label,'normalPrice',b.normal_price,'finalPrice',b.final_price,'startsAt',lower(b.applies),
      'endsAt',upper(b.applies),'expiresAt',b.expires_at,'minimum',b.minimum,'maximum',b.maximum,'fixture',b.fixture,
      'proposal',w.proposal,'claimed',w.claimed,'used',w.used) order by b.final_price,b.id),'[]')
      from app_private.socialing_benefits b join app_private.v82_partners v on v.id=b.partner
      join app_private.v7_venues l on l.id=b.venue and l.area=context.district
      left join lateral (
        select p0.id proposal,c.code is not null claimed,c.used_at is not null used from app_private.v7_proposals p0
        join app_private.friend_group_activities a on a.id=p0.friend_activity and a.room=gid and a.peer is null
        join app_private.v7_participants x on (x.proposal_id,x.user_id)=(p0.id,who)
          and x.status='JOINED' and x.consent_version=p0.version
        left join app_private.socialing_benefit_claims c on (c.benefit,c.proposal,c.version)=(b.id,p0.id,p0.version)
        where p0.status='CONFIRMED' and p0.venue=b.venue and b.applies @> tstzrange(p0.starts_at,p0.ends_at,'[)')
        order by p0.starts_at,p0.id limit 1
      ) w on true
      where b.activity=context.activity and app_private.socialing_benefit_active(b) and b.applies && context.windows);
  end if;
  perform app_private.lock_state();
  perform app_private.limit_action(who,'socialing_benefits',30);

  if action='create' then
    if not app_private.is_admin(who) or not exists(select 1 from app_private.v82_partners v
      where v.id=(body->>'partner')::uuid and v.status='APPROVED' and v.fixture=app_private.mock())
      or not exists(select 1 from app_private.socialing_catalog() c where c.id=body->>'activity')
      or not exists(select 1 from app_private.v7_venues v where v.id=body->>'venue' and v.enabled) then
      raise exception '승인된 공급자와 활동 장소를 확인해 주세요.';
    end if;
    insert into app_private.socialing_benefits(partner,venue,activity,title,terms,kind,normal_price,final_price,
      applies,expires_at,minimum,maximum,capacity,fixture)
      values((body->>'partner')::uuid,body->>'venue',body->>'activity',btrim(body->>'title'),btrim(body->>'terms'),body->>'type',
        (body->>'normalPrice')::int,(body->>'finalPrice')::int,tstzrange((body->>'startsAt')::timestamptz,(body->>'endsAt')::timestamptz,'[)'),
        (body->>'expiresAt')::timestamptz,(body->>'minimum')::int,(body->>'maximum')::int,(body->>'capacity')::int,app_private.mock())
      returning * into item;
    perform app_private.event(who,'socialing_benefit_created',item.id);
    return to_jsonb(item.id);
  elsif action='enable' then
    if not app_private.is_admin(who) or jsonb_typeof(body->'enabled') is distinct from 'boolean' then
      raise exception '혜택 관리 권한이 필요해요.';
    end if;
    update app_private.socialing_benefits b set enabled=(body->>'enabled')::boolean
      where b.id=bid and b.fixture=app_private.mock()
        and ((body->>'enabled')::boolean=false or app_private.v82_partner_public(b.partner) and b.expires_at>t);
    if not found then raise exception '변경할 수 없는 혜택이에요.'; end if;
    perform app_private.event(who,'socialing_benefit_enabled',bid);
    return 'true';
  elsif action='claim' then
    if not app_private.friend_room(who,gid) or not app_private.friend_intro_complete(who,gid) then
      raise exception '내 그룹에서 확인해 주세요.';
    end if;
    select * into item from app_private.socialing_benefits where id=bid;
    select p0.* into p from app_private.v7_proposals p0 join app_private.friend_group_activities a
      on (a.id,a.room)=(p0.friend_activity,gid) and a.peer is null
      join app_private.friend_group_matches m on m.room=a.room
      join app_private.socialing_matches s on s.match=m.id and s.activity=item.activity
      join app_private.v7_participants x on (x.proposal_id,x.user_id)=(p0.id,who)
        and x.status='JOINED' and x.consent_version=p0.version
      where p0.id=pid and p0.venue=item.venue and p0.status='CONFIRMED'
        and item.applies @> tstzrange(p0.starts_at,p0.ends_at,'[)');
    if p.id is null or not coalesce(app_private.socialing_benefit_active(item),false) then
      raise exception '혜택이 적용되는 확정 약속을 확인해 주세요.';
    end if;
    count_valid:=app_private.socialing_benefit_roster(p.id,p.version,gid,false);
    if count_valid not between item.minimum and item.maximum then raise exception '혜택 적용 인원을 확인해 주세요.'; end if;
    select * into claim from app_private.socialing_benefit_claims c where (c.benefit,c.proposal,c.version)=(bid,p.id,p.version);
    if claim.code is null then
      select count(*) into cap from app_private.socialing_benefit_claims c
        left join app_private.v7_proposals p0 on (p0.id,p0.version)=(c.proposal,c.version)
        where c.benefit=bid and (c.used_at is not null or p0.status='CONFIRMED');
      if cap>=item.capacity then raise exception '이 혜택은 모두 발급됐어요.'; end if;
      insert into app_private.socialing_benefit_claims(benefit,room,proposal,version,owner)
        values(bid,gid,p.id,p.version,who) returning * into claim;
      perform app_private.event(who,'socialing_benefit_claimed',bid);
    end if;
    return jsonb_build_object('code',claim.code,'used',claim.used_at is not null);
  elsif action='redeem' then
    if coalesce(body->>'code','') !~ '^[a-f0-9]{32}$' then raise exception '사용할 수 없는 혜택 코드예요.'; end if;
    select * into claim from app_private.socialing_benefit_claims c where c.code=body->>'code';
    select * into item from app_private.socialing_benefits where id=claim.benefit;
    if item.id is null or not coalesce(app_private.v82_partner_role(who,item.partner) in ('PLATFORM','ADMIN','OPERATOR'),false)
      or not app_private.socialing_benefit_active(item) then raise exception '사용할 수 없는 혜택 코드예요.'; end if;
    if claim.used_at is not null then return jsonb_build_object('state','USED'); end if;
    select * into p from app_private.v7_proposals where (id,version)=(claim.proposal,claim.version)
      and status='CONFIRMED' and verified_at is not null and venue=item.venue;
    if p.id is null or t<p.starts_at or not item.applies @> tstzrange(p.starts_at,p.ends_at,'[)')
      or not exists(select 1 from app_private.friend_group_activities a where (a.id,a.room)=(p.friend_activity,claim.room)
        and a.state<>'CANCELLED') then raise exception '방문 확인이 완료된 약속에서만 사용할 수 있어요.'; end if;
    count_valid:=app_private.socialing_benefit_roster(p.id,p.version,claim.room,true);
    if count_valid not between item.minimum and item.maximum then raise exception '현장에서 확인된 참가 인원을 확인해 주세요.'; end if;
    update app_private.socialing_benefit_claims set used_at=t,used_by=who where code=claim.code and used_at is null;
    perform app_private.event(who,'socialing_benefit_redeemed',item.id);
    return jsonb_build_object('state','REDEEMED');
  end if;
  raise exception '혜택 요청을 확인해 주세요.';
end $$;

revoke all on function app_private.socialing_benefit_active(app_private.socialing_benefits),
  app_private.socialing_benefit_roster(uuid,int,uuid,boolean),public.socialing_benefits(text,jsonb) from public,anon,authenticated;
grant execute on function public.socialing_benefits(text,jsonb) to authenticated;
