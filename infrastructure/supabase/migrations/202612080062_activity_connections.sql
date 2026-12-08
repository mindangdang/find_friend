-- Activity discovery has its own consent boundary. Existing group chat permissions are unchanged.
create table app_private.activity_contact_preferences (
  uid uuid primary key references public.profiles on delete cascade,
  enabled boolean not null
);
create table app_private.activity_saved_people (
  owner uuid references public.profiles on delete cascade,
  peer uuid references public.profiles on delete cascade,
  scope text check(scope in ('program','community')),
  context_id uuid,
  primary key(owner,peer,scope,context_id),
  check(owner<>peer)
);
create table app_private.activity_introductions (
  id uuid primary key default gen_random_uuid(),
  sender uuid not null references public.profiles on delete cascade,
  recipient uuid not null references public.profiles on delete cascade,
  scope text not null check(scope in ('program','community')),
  context_id uuid not null,
  body text not null check(length(body) between 1 and 160),
  state text not null default 'PENDING' check(state in ('PENDING','ACCEPTED','DECLINED','WITHDRAWN')),
  created_at timestamptz not null,
  check(sender<>recipient)
);
create unique index activity_introduction_pair on app_private.activity_introductions
  (least(sender,recipient),greatest(sender,recipient));
create index activity_introduction_sent on app_private.activity_introductions(sender,created_at desc);
create index activity_introduction_received on app_private.activity_introductions(recipient,created_at desc);

create table app_private.activity_conversation_posts (
  id uuid primary key default gen_random_uuid(),
  author uuid not null references public.profiles on delete cascade,
  scope text not null check(scope in ('program','community','private')),
  context_id uuid not null,
  body text not null check(length(body) between 1 and 400),
  created_at timestamptz not null
);
create index activity_conversation_recent on app_private.activity_conversation_posts(scope,context_id,created_at desc,id);
create index activity_conversation_author on app_private.activity_conversation_posts(author,created_at desc);

alter table app_private.activity_contact_preferences enable row level security;
alter table app_private.activity_saved_people enable row level security;
alter table app_private.activity_introductions enable row level security;
alter table app_private.activity_conversation_posts enable row level security;
revoke all on app_private.activity_contact_preferences, app_private.activity_saved_people,
  app_private.activity_introductions, app_private.activity_conversation_posts from public,anon,authenticated;

create table app_private.activity_report_evidence (
  report uuid primary key references public.reports on delete cascade,
  source uuid not null,
  kind text not null check(kind in ('post','introduction')),
  body text not null,
  unique(report,source)
);
alter table app_private.activity_report_evidence enable row level security;
revoke all on app_private.activity_report_evidence from public,anon,authenticated;

create function app_private.activity_context_visible(who uuid, place text, cid uuid) returns boolean
language sql stable set search_path='' as $$
  select app_private.active(who) and case place
    when 'program' then exists (
      select 1 from app_private.experience_cohorts c
      join app_private.experience_programs p on p.id=c.program
      where c.id=cid and c.status='RECRUITING' and c.opens_at<=app_private.clock() and c.closes_at>app_private.clock()
        and app_private.experience_public(c) and app_private.v82_partner_public(p.partner))
    when 'community' then app_private.community_preview_open(cid) and (
      app_private.member(who,cid) or app_private.recruitment_viewer_state(cid,who,null,null,false,false,true)='eligible')
    else false end
$$;

create function app_private.activity_person_visible(who uuid, peer uuid, place text, cid uuid) returns boolean
language sql stable set search_path='' as $$
  select app_private.activity_context_visible(who,place,cid)
    and app_private.v82_people_scope(who,peer,place,cid)
    and exists(select 1 from app_private.discovery_preview_consent d
      where (d.scope,d.context_id,d.uid)=(place,cid,peer))
$$;

create function app_private.activity_introduction_readable(i app_private.activity_introductions, who uuid) returns boolean
language sql stable set search_path='' as $$
  select who in (i.sender,i.recipient) and app_private.experience_pair(i.sender,i.recipient)
    and (app_private.activity_person_visible(i.sender,i.recipient,i.scope,i.context_id) or (
      i.state='ACCEPTED' and exists(select 1 from app_private.discovery_preview_consent d
        where (d.scope,d.context_id,d.uid)=(i.scope,i.context_id,i.recipient))
      and case i.scope when 'program' then exists(
        select 1 from app_private.experience_cohorts c join app_private.experience_members m on m.cohort=c.id
        where c.id=i.context_id and m.uid=i.recipient and m.preview and m.state='CONFIRMED'
          and m.agreed=c.version and c.experiment<>'A' and app_private.experience_public(c))
        when 'community' then app_private.open_group(i.context_id) and app_private.member(i.recipient,i.context_id)
        else false end))
$$;

create function app_private.activity_preference(who uuid) returns boolean
language sql stable set search_path='' as $$
  select coalesce((select enabled from app_private.activity_contact_preferences where uid=who),false)
$$;

create function app_private.activity_introduction_view(i app_private.activity_introductions, who uuid) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('id',i.id,'scope',i.scope,'context',i.context_id,'state',i.state,'incoming',who=i.recipient,
    'body',i.body,'createdAt',i.created_at,'peer',p.user_id,'nickname',p.nickname,'activity',
    case i.scope when 'program' then (select ep.title from app_private.experience_cohorts c
      join app_private.experience_programs ep on ep.id=c.program where c.id=i.context_id)
      else (select g.name from public.groups g where g.id=i.context_id) end)
  from public.profiles p where p.user_id=case when who=i.sender then i.recipient else i.sender end
$$;

-- Keep the public summary independent of board paging, search conditions and authenticated identity.
create function app_private.activity_facts(c app_private.experience_cohorts) returns jsonb
language sql stable set search_path='' as $$
  with attendance as (
    select a.uid,count(*)::int n,max(s.ends_at) latest from app_private.experience_sessions s
    join app_private.experience_attendance a on a.session=s.id and a.source='HOST'
    where s.cohort=c.id and s.ends_at<=app_private.clock() group by a.uid
  ), confirmed as (
    select m.uid,m.preview from app_private.experience_members m
    where m.cohort=c.id and m.state='CONFIRMED' and m.agreed=c.version and app_private.active(m.uid)
  ), upcoming as (
    select s.starts_at from app_private.experience_sessions s
    where s.cohort=c.id and s.starts_at>app_private.clock() and c.status in ('RECRUITING','CLOSED') order by s.starts_at
  )
  select jsonb_build_object(
    'id',c.id,'active30',(select count(*) from attendance a join confirmed m using(uid)
      where a.latest>app_private.clock()-interval '30 days'),
    'repeat',(select count(*) from attendance where n>=2),
    'confirmed',(select count(*) from confirmed),
    'publicCount',(select count(*) from confirmed m join app_private.discovery_preview_consent d
      on (d.scope,d.context_id,d.uid)=('program',c.id,m.uid)
      where m.preview and c.experiment<>'A' and c.status='RECRUITING'
        and app_private.clock()>=c.opens_at and c.closes_at>app_private.clock() and app_private.experience_public(c)),
    'upcoming',coalesce((select jsonb_agg(starts_at order by starts_at) from (select starts_at from upcoming limit 6) q),'[]'),
    'sessions',(select count(*) from app_private.experience_sessions where cohort=c.id),
    'nextConfirmed',case when exists(select 1 from upcoming) then (select count(*) from confirmed) end)
$$;

create function public.activity_card_facts(ids uuid[]) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if coalesce(cardinality(ids),0)>60 then raise exception '활동을 60개까지 확인할 수 있어요.'; end if;
  return (
    with selected as materialized (
      select c entity,c.id,c.status,c.closes_at from app_private.experience_cohorts c where c.id=any(ids) and app_private.experience_public(c)
    ), matches as (
      select d.context_id,
        count(*) filter(where v.show_age and abs(app_private.age(d.uid)-app_private.age(auth.uid()))<=me.age_tolerance) peers,
        count(*) filter(where exists(select 1 from public.user_interests x join public.user_interests y using(interest_id)
          where x.user_id=auth.uid() and y.user_id=d.uid)) common
      from selected c join app_private.discovery_preview_consent d on (d.scope,d.context_id)=('program',c.id)
      join public.private_user_data me on me.user_id=auth.uid()
      left join app_private.v82_preferences v on v.uid=d.uid
      where app_private.active(auth.uid()) and c.status='RECRUITING' and c.closes_at>app_private.clock()
        and app_private.v82_people_scope(auth.uid(),d.uid,'program',c.id)
      group by d.context_id
    )
    select coalesce(jsonb_agg(app_private.activity_facts(c.entity)||jsonb_build_object(
      'ageDistribution',app_private.v82_program_summary(c.entity)->'ageDistribution',
      'peerMatch',coalesce(m.peers>0,false),'commonMatch',coalesce(m.common>0,false)))
      ,'[]')
    from selected c left join matches m on m.context_id=c.id
  );
end $$;
revoke all on function public.activity_card_facts(uuid[]) from public,anon,authenticated;
grant execute on function public.activity_card_facts(uuid[]) to anon,authenticated;

create function public.activity_connections(action text,body jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  who uuid:=auth.uid(); cid uuid; person_id uuid; ident uuid; place text; content text; mode text;
  i app_private.activity_introductions; posted app_private.activity_conversation_posts;
  report_id uuid; saved boolean; now_at timestamptz:=app_private.clock();
  day_start timestamptz:=(date_trunc('day',now_at at time zone 'Asia/Seoul') at time zone 'Asia/Seoul');
  page_offset int; context_open boolean; summary jsonb; min_age int; max_age int;
  daily_send_limit constant int:=3; daily_receive_limit constant int:=3;
begin
  if not coalesce(app_private.active(who),false) then raise exception '가입 및 인증을 완료해 주세요.'; end if;
  if jsonb_typeof(body) is distinct from 'object' or length(body::text)>2600 then
    raise exception '요청 내용을 확인해 주세요.'; end if;
  cid:=(body->>'context')::uuid;
  person_id:=(body->>'peer')::uuid;
  ident:=(body->>'id')::uuid;
  place:=body->>'scope';
  mode:=coalesce(body->>'filter','all');
  content:=btrim(coalesce(body->>'text',''));

  if action='board' then
    min_age:=(body->>'minAge')::int;
    max_age:=(body->>'maxAge')::int;
    page_offset:=coalesce((body->>'offset')::int,0);
    if min_age not between 19 and 120 or max_age not between 19 and 120 or min_age>max_age
      or page_offset not between 0 and 300 or mode not in ('all','peers','common','new','met','confirmed') then
      raise exception '참가자 탐색 조건을 확인해 주세요.'; end if;
    perform app_private.limit_action(who,'activity_board',120);
    context_open:=coalesce(app_private.activity_context_visible(who,place,cid),false);
    if not context_open then return jsonb_build_object('open',false,'recommended','[]'::jsonb,
      'people','[]'::jsonb,'saved','[]'::jsonb,'more',false,'publicCount',0); end if;
    if place='program' then
      select app_private.activity_facts(c) into summary from app_private.experience_cohorts c where id=cid;
    end if;
    return (
      with visible as materialized (
        select p.user_id id,p.nickname,p.photo_path,p.bio,
          case when pref.show_age then app_private.age(p.user_id) end age,
          app_private.v7_met(who,p.user_id) met,
          exists(select 1 from app_private.activity_saved_people s
            where (s.owner,s.peer,s.scope,s.context_id)=(who,p.user_id,place,cid)) saved,
          app_private.activity_preference(p.user_id) and app_private.ages_compatible(who,p.user_id)
            and not exists(select 1 from app_private.activity_introductions x
              where least(x.sender,x.recipient)=least(who,p.user_id) and greatest(x.sender,x.recipient)=greatest(who,p.user_id)) contact,
          coalesce(interests.labels,'[]'::jsonb) interests,coalesce(interests.common,0)::int common,

          case place when 'program' then not exists(
            select 1 from app_private.experience_attendance a join app_private.experience_sessions s on s.id=a.session
            join app_private.experience_cohorts prior on prior.id=s.cohort
            join app_private.experience_cohorts current_cohort on current_cohort.program=prior.program and current_cohort.id=cid
            where a.uid=p.user_id and a.source='HOST' and s.ends_at<=now_at)
          else not exists(
            select 1 from public.meetings mt join public.meeting_checkins k on (k.meeting_id,k.version)=(mt.id,mt.version)
            where mt.group_id=cid and k.user_id=p.user_id and k.status='CHECKED_IN'
              and mt.status in ('VERIFIED','CLOSED') and mt.closed_at<=now_at) end newcomer
        from app_private.discovery_preview_consent d join public.profiles p on p.user_id=d.uid
        left join app_private.v82_preferences pref on pref.uid=d.uid
        left join lateral (
          select jsonb_agg(it.label order by it.label) labels,count(me.user_id) common
          from public.user_interests theirs join public.interests it on it.id=theirs.interest_id
          left join public.user_interests me on me.interest_id=theirs.interest_id and me.user_id=who
          where theirs.user_id=d.uid
        ) interests on true
        where (d.scope,d.context_id)=(place,cid) and app_private.v82_people_scope(who,d.uid,place,cid)
      ), scored as (
        select v.*,v.age is not null and abs(v.age-app_private.age(who))<=
          (select age_tolerance from public.private_user_data where user_id=who) same_age,
          jsonb_build_object('id',v.id,'nickname',v.nickname,'photo',v.photo_path,'bio',v.bio,'age',v.age,
            'met',v.met,'saved',v.saved,'contact',v.contact,'interests',v.interests,'newcomer',v.newcomer) item
        from visible v
      ), recommended as (
        select item,(case when same_age then 2 else 0 end + least(common,2) + case when met then 1 else 0 end) score,
          md5(who::text||id::text||day_start::text) rotation from scored
        order by score desc,rotation limit 4
      ), filtered as materialized (
        select id,nickname,item from scored
        where case mode when 'peers' then same_age when 'common' then common>0 when 'new' then newcomer
          when 'met' then met when 'confirmed' then place='program' else true end
          and (min_age is null or age>=min_age) and (max_age is null or age<=max_age)
        order by nickname,id offset page_offset limit 9
      )
      select jsonb_build_object('open',true,'publicCount',case place when 'program' then summary->'publicCount'
        else to_jsonb((select count(*) from app_private.discovery_preview_consent d
          where (d.scope,d.context_id)=('community',cid) and app_private.active(d.uid)
            and app_private.member(d.uid,cid))) end,
        'facts',summary,
        'recommended',coalesce((select jsonb_agg(item order by score desc,rotation) from recommended),'[]'),
        'people',coalesce((select jsonb_agg(item order by nickname,id) from
          (select * from filtered order by nickname,id limit 8) page),'[]'),
        'saved',coalesce((select jsonb_agg(item order by nickname,id) from scored where scored.saved),'[]'),
        'more',(select count(*)>8 from filtered)));
  end if;
  if action='report_evidence' then
    if not app_private.is_admin(who) then raise exception '관리자 권한이 필요해요.'; end if;
    return coalesce((select to_jsonb(e.body) from app_private.activity_report_evidence e where e.report=ident),'null');
  end if;
  if action='settings' then return to_jsonb(app_private.activity_preference(who)); end if;
  if action='inbox' then
    return coalesce((select jsonb_agg(app_private.activity_introduction_view(x,who) order by x.created_at desc)
      from (select * from app_private.activity_introductions x where who in (x.sender,x.recipient)
        and app_private.activity_introduction_readable(x,who) order by x.created_at desc limit 80) x),'[]');
  end if;

  if action in ('conversation','post','report_post','block_post') then
    if place='private' then
      select * into i from app_private.activity_introductions where id=cid;
      context_open:=i.state='ACCEPTED' and app_private.activity_introduction_readable(i,who);
    else
      context_open:=app_private.activity_context_visible(who,place,cid);
    end if;
    if not coalesce(context_open,false) then raise exception '열 수 없는 대화예요.'; end if;
    if action='conversation' then
      perform app_private.limit_action(who,'activity_conversation_read',120);
      return jsonb_build_object('context',case when place='private' then app_private.activity_introduction_view(i,who) end,
        'posts',coalesce((
          select jsonb_agg(jsonb_build_object('id',q.id,'text',q.body,'nickname',q.nickname,'mine',q.author=who,
            'role',q.role,'createdAt',q.created_at) order by q.created_at,q.id)
          from (select m.*,p.nickname,
            case when place='private' then null
              when place='program' then coalesce((select case
                when ep.created_by=m.author or app_private.v82_partner_role(m.author,ep.partner) is not null then '운영자'
                when em.state='CONFIRMED' and em.agreed=ec.version then '참가 확정'
                when em.state in ('APPROVAL_PENDING','PAYMENT_PENDING','WAITING_TERMS') then '참가 신청' else '관심자' end
                from app_private.experience_cohorts ec join app_private.experience_programs ep on ep.id=ec.program
                left join app_private.experience_members em on em.cohort=ec.id and em.uid=m.author
                where ec.id=cid),'관심자')
              when app_private.recruitment_manager(cid,m.author) then '운영자'
              when app_private.member(m.author,cid) then '등록 회원' else '관심자' end role
          from app_private.activity_conversation_posts m join public.profiles p on p.user_id=m.author
          where (m.scope,m.context_id)=(place,cid) and app_private.active(m.author)
            and (m.author=who or not app_private.discovery_blocked(who,m.author))
          order by m.created_at desc,m.id desc limit 50) q),'[]'));
    end if;
  end if;

  perform app_private.lock_state();
  perform app_private.limit_action(who,'activity_connection_write',45);
  if action='set_settings' and jsonb_typeof(body->'enabled')='boolean' then
    saved:=(body->>'enabled')::boolean;
    insert into app_private.activity_contact_preferences values(who,saved)
      on conflict(uid) do update set enabled=excluded.enabled;
    return to_jsonb(saved);
  end if;
  if action='save' and jsonb_typeof(body->'enabled')='boolean' then
    saved:=(body->>'enabled')::boolean;
    if saved then
      if not coalesce(app_private.activity_person_visible(who,person_id,place,cid),false) then
        raise exception '현재 볼 수 있는 참가자만 저장할 수 있어요.'; end if;
      if (select count(*) from app_private.activity_saved_people where owner=who)>=100 and not exists(
        select 1 from app_private.activity_saved_people where (owner,peer,scope,context_id)=(who,person_id,place,cid)) then
        raise exception '참가자는 최대 100명까지 저장할 수 있어요.'; end if;
      insert into app_private.activity_saved_people values(who,person_id,place,cid) on conflict do nothing;
    else
      delete from app_private.activity_saved_people s where (s.owner,s.peer,s.scope,s.context_id)=(who,person_id,place,cid);
    end if;
    return to_jsonb(saved);
  end if;
  if action='introduce' then
    if length(content) not between 1 and 160
      or not coalesce(app_private.activity_person_visible(who,person_id,place,cid),false)
      or not app_private.ages_compatible(who,person_id) or not app_private.activity_preference(person_id) then
      raise exception '현재 이 참가자에게 메시지를 보낼 수 없어요.'; end if;
    if (select count(*) from app_private.activity_introductions where sender=who and created_at>=day_start)>=daily_send_limit then
      raise exception '새 호감 메시지는 하루에 3개까지 보낼 수 있어요.'; end if;
    if (select count(*) from app_private.activity_introductions where recipient=person_id and created_at>=day_start)>=daily_receive_limit then
      raise exception '상대의 수신 한도가 찼어요.'; end if;
    insert into app_private.activity_introductions(sender,recipient,scope,context_id,body,created_at)
      values(who,person_id,place,cid,content,now_at) on conflict do nothing returning * into i;
    if i.id is null then raise exception '이 참가자와 주고받은 호감 메시지가 있어요.'; end if;
    perform app_private.notice(person_id,'활동에서 온 호감 메시지','활동과 메시지를 확인하고 답할 수 있어요.','/conversations');
    return app_private.activity_introduction_view(i,who);
  end if;
  if action in ('accept','decline','withdraw','report_introduction','block') then
    select * into i from app_private.activity_introductions where id=ident;
    if i.id is null or not coalesce(app_private.activity_introduction_readable(i,who),false) then
      raise exception '열 수 없는 메시지예요.'; end if;
    if action='block' then
      person_id:=case when who=i.sender then i.recipient else i.sender end;
      insert into public.user_blocks(blocker,blocked,created_at) values(who,person_id,now_at) on conflict do nothing;
      update public.group_invitations set status='DECLINED' where status='PENDING'
        and (sender,invitee) in ((who,person_id),(person_id,who));
      return 'true'::jsonb;
    end if;
    if action='report_introduction' and who=i.recipient and length(content) between 1 and 400 then
      if exists(select 1 from app_private.activity_report_evidence e join public.reports r on r.id=e.report
        where r.reporter=who and e.source=i.id and e.kind='introduction') then return 'true'::jsonb; end if;
      insert into public.reports(reporter,target_user,reason,created_at)
        values(who,i.sender,content,now_at) returning id into report_id;
      insert into app_private.activity_report_evidence values(report_id,i.id,'introduction',i.body);
      return 'true'::jsonb;
    end if;
    if action='withdraw' and i.state in ('PENDING','ACCEPTED') then
      update app_private.activity_introductions set state='WITHDRAWN' where id=i.id returning * into i;
    elsif who=i.recipient and i.state='PENDING' and action in ('accept','decline') then
      update app_private.activity_introductions set state=case action when 'accept' then 'ACCEPTED' else 'DECLINED' end
        where id=i.id returning * into i;
      if action='accept' then perform app_private.notice(i.sender,'호감 메시지가 수락됐어요.','개인 대화에서 이어서 이야기할 수 있어요.','/conversations'); end if;
    else raise exception '메시지 상태를 다시 확인해 주세요.'; end if;
    return app_private.activity_introduction_view(i,who);
  end if;
  if action='post' and length(content) between 1 and 400 then
    if place='private' then
      select * into i from app_private.activity_introductions where id=cid;
      context_open:=i.state='ACCEPTED' and app_private.activity_introduction_readable(i,who);
    else context_open:=app_private.activity_context_visible(who,place,cid);
    end if;
    if not coalesce(context_open,false) then raise exception '열 수 없는 대화예요.'; end if;
    if (select count(*) from app_private.activity_conversation_posts where author=who
      and created_at>=now_at-interval '1 hour')>=20 then raise exception '잠시 후 다시 보내 주세요.'; end if;
    insert into app_private.activity_conversation_posts(author,scope,context_id,body,created_at)
      values(who,place,cid,content,now_at);
    return 'true'::jsonb;
  end if;
  if action in ('report_post','block_post') and
    (action='block_post' or length(content) between 1 and 400) then
    if place='private' then
      select * into i from app_private.activity_introductions where id=cid;
      context_open:=i.state='ACCEPTED' and app_private.activity_introduction_readable(i,who);
    else context_open:=app_private.activity_context_visible(who,place,cid);
    end if;
    if not coalesce(context_open,false) then raise exception '열 수 없는 대화예요.'; end if;
    select * into posted from app_private.activity_conversation_posts p
      where p.id=ident and (p.scope,p.context_id)=(place,cid) and p.author<>who
        and not app_private.discovery_blocked(who,p.author);
    if posted.id is null then raise exception '대상 메시지를 확인해 주세요.'; end if;
    if action='block_post' then
      insert into public.user_blocks(blocker,blocked,created_at) values(who,posted.author,now_at) on conflict do nothing;
      update public.group_invitations set status='DECLINED' where status='PENDING'
        and (sender,invitee) in ((who,posted.author),(posted.author,who));
      return 'true'::jsonb;
    end if;
    if exists(select 1 from app_private.activity_report_evidence e join public.reports r on r.id=e.report
      where r.reporter=who and e.source=posted.id and e.kind='post') then return 'true'::jsonb; end if;
    insert into public.reports(reporter,target_user,target_group,reason,created_at)
      values(who,posted.author,case when place='community' then cid end,content,now_at) returning id into report_id;
    insert into app_private.activity_report_evidence values(report_id,posted.id,'post',posted.body);
    return 'true'::jsonb;
  end if;
  raise exception '활동 대화 요청을 확인해 주세요.';
end $$;
revoke all on function public.activity_connections(text,jsonb) from public,anon,authenticated;
grant execute on function public.activity_connections(text,jsonb) to authenticated;
