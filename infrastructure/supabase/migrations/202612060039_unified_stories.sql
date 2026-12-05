-- The original row retains the last approved audience, even after deletion or expiry.
alter table app_private.social_stories
  drop constraint social_stories_check,
  add column kind text not null default 'TEXT' check(kind in ('TEXT','MEETING_INTENT','BORED_NOW')),
  add column intensity int,
  add column version uuid not null default gen_random_uuid(),
  add constraint social_story_intensity check((kind='TEXT' and intensity is null)
    or (kind<>'TEXT' and intensity is not null and intensity between 1 and 3)),
  add constraint social_story_duration check(expires_at=created_at+
    case when kind='BORED_NOW' then interval '2 hours' else interval '24 hours' end);

create or replace function app_private.story_card(s app_private.social_stories) returns jsonb
language sql stable set search_path='' as $$
  select case when s.text is not null and s.expires_at>app_private.clock() then
    jsonb_build_object('id',s.id,'text',s.text,'expiresAt',s.expires_at,'kind',s.kind,'intensity',s.intensity) end
$$;

create or replace function public.social_story(action text,body jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); t timestamptz:=app_private.clock(); note text; audience text;
  kind_value text:=coalesce(body->>'kind','TEXT'); strength int; lifetime interval;
  unchanged boolean; expected text:=body->>'expectedStoryId';
  expected_version text:=body->>'expectedVersion';
  story app_private.social_stories; target uuid; report uuid; card jsonb; category text;
begin
  if uid is null or not app_private.active(uid) then raise exception '가입 및 인증을 완료해 주세요.'; end if;
  if length(body::text)>600 then raise exception '입력 항목을 확인해 주세요.'; end if;
  if action in ('set','clear','report') then
    perform app_private.lock_state();
    t:=app_private.clock();
  end if;
  if action='get' then
    perform app_private.limit_action(uid,'story_read',90);
  elsif action='view' then
    perform app_private.limit_action(uid,'story_view',90);
    return app_private.story_visible(uid,(body->>'id')::uuid);
  elsif action='set' then
    select * into story from app_private.social_stories where user_id=uid;
    perform app_private.limit_action(uid,'story_write',6);
    if not exists(select 1 from public.private_user_data where user_id=uid and social_mode='I') then
      raise exception 'I 모드에서 스토리를 작성할 수 있어요.';
    end if;
    if kind_value not in ('TEXT','MEETING_INTENT','BORED_NOW') then
      raise exception '스토리 유형을 확인해 주세요.';
    end if;
    note:=case kind_value when 'MEETING_INTENT' then '새로운 친구를 만나고 싶어요'
      when 'BORED_NOW' then '나 지금 심심해요'
      else trim(regexp_replace(coalesce(body->>'text',''),'[[:space:]]+',' ','g')) end;
    audience:=coalesce(body->>'scope',story.scope);
    strength:=case when kind_value<>'TEXT' then coalesce((body->>'intensity')::int,
      case when kind_value=story.kind and story.text is not null and story.expires_at>t then story.intensity
        when kind_value='BORED_NOW' then 3 else 2 end) end;
    lifetime:=case when kind_value='BORED_NOW' then interval '2 hours' else interval '24 hours' end;
    if char_length(note) not between 1 and 80 or audience is null or audience not in ('new','met','all')
      or (kind_value<>'TEXT' and strength not between 1 and 3) then
      raise exception '메시지, 공개 범위와 만남 의사 강도를 확인해 주세요.';
    end if;
    if note ~* '(https?://|www[.]|[[:alnum:]_.+-]+@[[:alnum:].-]+|([0-9][ .()-]*){7,}|[가-힣]+(로|길)[ ]*[0-9]+|[가-힣]+(동|리)[ ]+[0-9]+[-][0-9]+)' then
      raise exception '연락처, 링크, 상세 주소는 스토리에 올릴 수 없어요.';
    end if;
    unchanged:=story.text is not null and story.expires_at>t
      and (story.kind,story.text,story.scope,story.intensity) is not distinct from (kind_value,note,audience,strength);
    if not unchanged then
      if (expected_version is not null and story.version::text is distinct from expected_version)
        or (((story.text is not null and story.expires_at>t and story.kind<>kind_value) or expected is not null)
          and (story.id::text is distinct from expected or story.text is null or story.expires_at<=t)) then
        raise exception '스토리가 바뀌었어요. 다시 확인해 주세요.';
      end if;
      insert into app_private.social_stories as s(user_id,text,scope,kind,intensity,created_at,expires_at)
        values(uid,note,audience,kind_value,strength,t,t+lifetime)
        on conflict(user_id) do update set text=excluded.text,scope=excluded.scope,kind=excluded.kind,intensity=excluded.intensity,
          version=excluded.version,
          id=case when s.text is null or s.expires_at<=t or s.kind<>excluded.kind then excluded.id else s.id end,
          created_at=case when s.text is null or s.expires_at<=t or s.kind<>excluded.kind then t else s.created_at end,
          expires_at=case when s.text is null or s.expires_at<=t or s.kind<>excluded.kind then excluded.expires_at else s.expires_at end;
    end if;
  elsif action='clear' then
    perform app_private.limit_action(uid,'story_write',6);
    update app_private.social_stories set text=null,version=gen_random_uuid() where user_id=uid and text is not null
      and (expected is null or id::text=expected) and (expected_version is null or version::text=expected_version);
    if not found and exists(select 1 from app_private.social_stories where user_id=uid and text is not null and expires_at>t) then
      raise exception '스토리가 바뀌었어요. 다시 확인해 주세요.';
    end if;
  elsif action='report' then
    perform app_private.limit_action(uid,'story_report',6);
    target:=(body->>'id')::uuid;
    category:=body->>'category';
    if category is null or category not in ('스팸','성희롱','개인정보 침해','괴롭힘 및 기타') then
      raise exception '신고 사유를 선택해 주세요.';
    end if;
    card:=app_private.story_visible(uid,target);
    if uid=target or card is null or card->>'id' is distinct from body->>'storyId' then
      raise exception '지금 확인할 수 있는 스토리가 아니에요.';
    end if;
    if not exists(select 1 from app_private.story_report_evidence where story_id=(card->>'id')::uuid and reporter=uid) then
      insert into public.reports(reporter,target_user,reason,created_at)
        values(uid,target,'스토리 · '||category,t) returning id into report;
      insert into app_private.story_report_evidence values(report,(card->>'id')::uuid,uid,card->>'text',t+interval '90 days');
    end if;
    return jsonb_build_object('ok',true);
  else
    raise exception '지원하지 않는 요청이에요.';
  end if;
  select * into story from app_private.social_stories where user_id=uid;
  return jsonb_build_object('now',t,'story',app_private.story_card(story)||jsonb_build_object('scope',story.scope,'version',story.version),
    'savedScope',story.scope,'canPost',exists(select 1 from public.private_user_data where user_id=uid and social_mode='I'));
end $$;

create or replace function app_private.clean_social_stories() returns void
language sql set search_path='' as $$
  update app_private.social_stories set text=null where text is not null and expires_at<=app_private.clock();
  delete from app_private.story_report_evidence where expires_at<=app_private.clock();
$$;

create or replace function app_private.intents_for(viewer uuid,target uuid,relationship text,search jsonb default null)
returns table(cards jsonb,marker jsonb,top_tier int,quality numeric,slot_score numeric,frequency_score numeric)
language sql stable set search_path='' as $$
  with audience as materialized (select app_private.intent_audience(viewer,target,relationship) as allowed), potential as materialized (
    select i,app_private.intent_terms(i.id) terms
    from audience a cross join app_private.user_intents i where a.allowed and i.user_id=target
      and i.status='active' and i.expires_at>app_private.clock() and app_private.intent_publishable(i,relationship)
  ), visible as materialized (
    select (p.i).id,(p.i).title,(p.i).intensity,(p.i).starts_at,(p.i).expires_at,
      app_private.intent_display(p.i)||
        case when fit.reason is not null then jsonb_build_object('reason',fit.reason) else '{}' end as card,
      coalesce(fit.tier,0) as tier,fit.quality,fit.slot_score,fit.frequency_score
    from potential p left join lateral app_private.intent_fit(p.i,p.terms,search,app_private.clock()) fit on search is not null
    where search is null or fit.tier is not null
    order by tier desc,fit.quality desc nulls last,fit.slot_score desc nulls last,fit.frequency_score desc nulls last,
      (p.i).intensity desc,(p.i).updated_at desc,(p.i).id limit 5
  ), sorted as (
    select *,row_number() over(order by v.tier desc,v.quality desc nulls last,v.slot_score desc nulls last,v.frequency_score desc nulls last,
      v.intensity desc,v.id) as seq from visible v
  ), quick as materialized (
    select case when search is null then app_private.story_visible(viewer,target,relationship) end as story
  )
  select (select coalesce(jsonb_agg(s.card order by s.seq),'[]') from sorted s),
    (select marker from (
      select jsonb_build_object('title',title,'activity','other','intensity',intensity,'startsAt',starts_at,'endsAt',expires_at) marker,
        intensity, false as immediate from sorted where seq=1
      union all
      select jsonb_build_object('storyId',story->'id','title',story->'text','activity','other','intensity',story->'intensity',
        'startsAt',(story->>'expiresAt')::timestamptz - case when story->>'kind'='BORED_NOW' then interval '2 hours' else interval '24 hours' end,
        'endsAt',story->'expiresAt'),(story->>'intensity')::int,true
      from quick where story->>'kind' in ('MEETING_INTENT','BORED_NOW')
    ) markers order by intensity desc,immediate desc limit 1),
    (select tier from sorted where seq=1), (select s.quality from sorted s where seq=1),
    (select s.slot_score from sorted s where seq=1),(select s.frequency_score from sorted s where seq=1)
$$;
