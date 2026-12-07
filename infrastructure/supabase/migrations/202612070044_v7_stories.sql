-- A story owns its short-lived activity projection. The independent intent table is untouched.
alter table app_private.social_stories
  drop constraint social_stories_kind_check,
  drop constraint social_story_intensity,
  add constraint social_stories_kind_check check(kind in ('TEXT','MEETING_INTENT','BORED_NOW','ACTIVITY_INTENT')),
  add constraint social_story_intensity check((kind='TEXT' and intensity is null)
    or (kind<>'TEXT' and intensity between 1 and 3 and intensity is not null)),
  add column v7 boolean not null default false,
  add column activity_id text references app_private.intent_activities,
  add column purpose text,
  add column available_at timestamptz,
  add column duration_minutes int check(duration_minutes between 15 and 480),
  add column budget_max int check(budget_max between 0 and 10000000),
  add column accepts_proposals boolean not null default false,
  add column photo bytea check(octet_length(photo)<=262144),
  add constraint story_activity_required check(text is null or kind<>'ACTIVITY_INTENT'
    or (v7 and activity_id is not null and available_at is not null)),
  add constraint story_proposal_activity_required check(not accepts_proposals or (v7 and activity_id is not null));

create index social_story_discovery_v7 on app_private.social_stories(created_at desc,id)
  where v7 and text is not null;

-- Keep only JPEG image segments. Strip APP0–APP15, comments, and everything after EOI.
-- Cap compressed size and frame dimensions before serving authenticated viewers.
create function app_private.story_jpeg(image bytea) returns bytea
language plpgsql immutable strict set search_path='' as $$
declare
  n int:=octet_length(image); p int:=2; start_pos int; marker int; segment_length int;
  scan_start int; in_scan boolean:=false; has_frame boolean:=false; has_scan boolean:=false;
  width int; height int; result bytea:=decode('ffd8','hex');
begin
  if n not between 16 and 262144 or substring(image for 2)<>result then return null; end if;
  while p<n loop
    if in_scan then
      scan_start:=p;
      while p+1<n loop
        if get_byte(image,p)=255 then
          marker:=get_byte(image,p+1);
          if marker=0 or marker between 208 and 215 then
            p:=p+2;
            continue;
          elsif marker<>255 then exit;
          end if;
        end if;
        p:=p+1;
      end loop;
      result:=result||substring(image from scan_start+1 for p-scan_start);
      in_scan:=false;
    end if;
    if p+1>=n or get_byte(image,p)<>255 then return null; end if;
    while p+1<n and get_byte(image,p+1)=255 loop p:=p+1; end loop;
    if p+1>=n then return null; end if;
    start_pos:=p;
    marker:=get_byte(image,p+1);
    p:=p+2;
    if marker=217 then
      if not has_frame or not has_scan then return null; end if;
      return result||decode('ffd9','hex');
    end if;
    if p+1>=n then return null; end if;
    segment_length:=get_byte(image,p)*256+get_byte(image,p+1);
    if segment_length<2 or p+segment_length>n then return null; end if;
    if marker between 224 and 239 or marker=254 then
      p:=p+segment_length;
      continue;
    elsif marker in (192,193,194) then
      if has_frame or segment_length<11 or get_byte(image,p+2)<>8 then return null; end if;
      height:=get_byte(image,p+3)*256+get_byte(image,p+4);
      width:=get_byte(image,p+5)*256+get_byte(image,p+6);
      if width not between 1 and 1000 or height not between 1 and 1000 then return null; end if;
      has_frame:=true;
    elsif marker=218 then
      if not has_frame or segment_length<6 then return null; end if;
      has_scan:=true;
      in_scan:=true;
    elsif marker not in (196,219,221) then return null;
    end if;
    p:=p+segment_length;
    result:=result||substring(image from start_pos+1 for p-start_pos);
  end loop;
  return null;
end $$;

create function app_private.story_v7_card(s app_private.social_stories) returns jsonb
language sql stable set search_path='' as $$
  select app_private.story_card(s)||jsonb_build_object(
    'v7',s.v7,'hasPhoto',s.photo is not null,'version',s.version,
    'activity',(select jsonb_build_object('id',a.id,'label',a.label) from app_private.intent_activities a
      where a.id=s.activity_id and a.active),
    'purpose',s.purpose,'availableAt',s.available_at,'durationMinutes',s.duration_minutes,'budgetMax',s.budget_max,
    'acceptsProposals',s.accepts_proposals)
$$;

-- V6 lookups retain their existing audiences and payload. V7 requires a fresh publication decision.
create function app_private.story_v7_visible(viewer uuid,target uuid) returns jsonb
language sql stable set search_path='' as $$
  select case when viewer=target then null
    when s.v7 then case when s.text is not null and s.expires_at>app_private.clock() and
      app_private.active(viewer) and app_private.active(target) and not app_private.discovery_blocked(viewer,target)
      and ((s.scope in ('new','all') and not app_private.met(viewer,target) and app_private.eligible(viewer,target))
        or (s.scope in ('met','all') and app_private.met(viewer,target)))
      then app_private.story_v7_card(s)||jsonb_build_object('acceptsProposals',s.accepts_proposals
        and (s.available_at is null or s.available_at>app_private.clock())
        and app_private.v7_pair(viewer,target)
        and exists(select 1 from app_private.v7_preferences p where p.user_id=target and p.discoverable)
        and exists(select 1 from app_private.intent_activities a where a.id=s.activity_id and a.active)
        and exists(select 1 from app_private.intent_policies p where (p.purpose,p.method)=(s.purpose,'offline') and p.enabled))
      end
    else app_private.story_visible(viewer,target) end
  from app_private.social_stories s where s.user_id=target
$$;

create function app_private.story_opportunity(viewer uuid,target uuid,story_id uuid,activity text) returns jsonb
language sql stable set search_path='' as $$
  select card from (select app_private.story_v7_visible(viewer,target) as card) s
  where card->>'id'=story_id::text and card#>>'{activity,id}'=activity
    and card->'acceptsProposals'='true'::jsonb and app_private.eligible(viewer,target)
$$;

create or replace function app_private.story_visible(viewer uuid,target uuid,audience text default null) returns jsonb
language sql stable set search_path='' as $$
  select app_private.story_card(s)
  from app_private.social_stories s join public.private_user_data u using(user_id)
  where s.user_id=target and not s.v7 and u.social_mode='I' and app_private.active(target)
    and app_private.active(viewer) and not app_private.discovery_blocked(viewer,target)
    and ((audience is distinct from 'met' and s.scope in ('new','all') and app_private.can_discover(viewer)
        and app_private.receptive(target) and app_private.eligible(viewer,target))
      or (audience is distinct from 'new' and s.scope in ('met','all') and app_private.met(viewer,target)))
$$;

create or replace function app_private.clean_social_stories() returns void
language sql set search_path='' as $$
  update app_private.social_stories
    set text=null,photo=null,available_at=null,duration_minutes=null,budget_max=null,activity_id=null,
      purpose=null,accepts_proposals=false,version=gen_random_uuid()
    where text is not null and expires_at<=app_private.clock();
  delete from app_private.story_report_evidence where expires_at<=app_private.clock();
$$;

revoke execute on function app_private.story_jpeg(bytea), app_private.story_v7_card(app_private.social_stories),
  app_private.story_v7_visible(uuid,uuid), app_private.story_opportunity(uuid,uuid,uuid,text)
  from public,anon,authenticated;

create or replace function public.social_story(action text,body jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); t timestamptz:=app_private.clock(); note text; audience text;
  kind_value text:=coalesce(body->>'kind','TEXT'); strength int; lifetime interval;
  unchanged boolean; expected text:=body->>'expectedStoryId';
  expected_version text:=body->>'expectedVersion';
  story app_private.social_stories; target uuid; report uuid; card jsonb; category text;
  v7_request boolean:=action in ('get_v7','view_v7','set_v7','clear_v7','report_v7','photo_v7','discover_v7');
  activity_value text; purpose_value text; available_value timestamptz; duration_value int; budget_value int;
  accepts_value boolean:=false; image_value bytea;
begin
  if uid is null or app_private.active(uid) is distinct from true then raise exception '가입 및 인증을 완료해 주세요.'; end if;
  if length((body-'photo')::text)>(case when v7_request then 1200 else 600 end)
    or length(body->>'photo')>350000 or (body ? 'photo' and action<>'set_v7') then
    raise exception '입력 항목을 확인해 주세요.';
  end if;
  if action in ('set','clear','report','set_v7','clear_v7','report_v7') then
    perform app_private.lock_state();
    t:=app_private.clock();
  end if;
  if action in ('get','get_v7') then
    perform app_private.limit_action(uid,'story_read',90);
  elsif action in ('view','view_v7') then
    perform app_private.limit_action(uid,'story_view',90);
    if v7_request then return app_private.story_v7_visible(uid,(body->>'id')::uuid); end if;
    return app_private.story_visible(uid,(body->>'id')::uuid);
  elsif action='discover_v7' then
    perform app_private.limit_action(uid,'story_discover',45);
    return (select coalesce(jsonb_agg(recent.card order by recent.created_at desc,recent.id),'[]') from (
      select jsonb_build_object('id',p.user_id,'nickname',p.nickname,'story',visible.card,
        'canOpenProfile',app_private.v7_pair(uid,s.user_id)
          and exists(select 1 from app_private.v7_preferences pref where pref.user_id=s.user_id and pref.discoverable)) as card,s.created_at,s.id
      from app_private.social_stories s join public.profiles p using(user_id)
      cross join lateral (select app_private.story_v7_visible(uid,s.user_id) as card) visible
      where s.v7 and s.user_id<>uid and s.text is not null and s.expires_at>t and visible.card is not null
      order by s.created_at desc,s.id limit 8
    ) recent);
  elsif action='photo_v7' then
    perform app_private.limit_action(uid,'story_photo',120);
    target:=(body->>'id')::uuid;
    select * into story from app_private.social_stories where user_id=target and v7 and text is not null and expires_at>t
      and id=(body->>'storyId')::uuid and version=(body->>'version')::uuid;
    if found and (target=uid or app_private.story_v7_visible(uid,target) is not null) then
      return to_jsonb(translate(encode(story.photo,'base64'),E'\n\r',''));
    end if;
    return null;
  elsif action in ('set','set_v7') then
    select * into story from app_private.social_stories where user_id=uid;
    perform app_private.limit_action(uid,'story_write',6);
    if not v7_request and not exists(select 1 from public.private_user_data where user_id=uid and social_mode='I') then
      raise exception 'I 모드에서 스토리를 작성할 수 있어요.';
    end if;
    if kind_value not in ('TEXT','MEETING_INTENT','BORED_NOW') and not (v7_request and kind_value='ACTIVITY_INTENT') then
      raise exception '스토리 유형을 확인해 주세요.';
    end if;
    if not v7_request and story.v7 and story.text is not null and story.expires_at>t then
      raise exception '현재 스토리 화면에서 수정해 주세요.';
    end if;
    note:=case kind_value when 'MEETING_INTENT' then '새로운 친구를 만나고 싶어요'
      when 'BORED_NOW' then '나 지금 심심해요'
      when 'ACTIVITY_INTENT' then '함께할 사람 찾아요'
      else trim(regexp_replace(coalesce(body->>'text',''),'[[:space:]]+',' ','g')) end;
    audience:=coalesce(body->>'scope',case when not v7_request or story.v7 then story.scope end);
    if v7_request then
      if jsonb_typeof(body->'acceptsProposals') not in ('boolean','null') then
        raise exception '활동 제안 수신 설정을 확인해 주세요.';
      end if;
      activity_value:=nullif(body->>'activity','');
      if activity_value is not null then
        if not exists(select 1 from app_private.intent_activities a where a.id=activity_value and a.active)
          or kind_value not in ('TEXT','ACTIVITY_INTENT') then raise exception '활동을 다시 골라 주세요.'; end if;
        purpose_value:=coalesce(body->>'purpose','hobby');
        if not exists(select 1 from app_private.intent_policies p where (p.purpose,p.method)=(purpose_value,'offline') and p.enabled) then
          raise exception '지원하는 만남 목적을 골라 주세요.';
        end if;
      end if;
      available_value:=(body->>'availableAt')::timestamptz;
      duration_value:=(body->>'durationMinutes')::int;
      budget_value:=(body->>'budgetMax')::int;
      accepts_value:=coalesce((body->>'acceptsProposals')::boolean,false);
      if (kind_value='ACTIVITY_INTENT' and (activity_value is null or available_value is null))
        or (kind_value<>'ACTIVITY_INTENT' and (available_value is not null or duration_value is not null or budget_value is not null))
        or (available_value is not null and (available_value>t+interval '30 days'
          or (available_value<=t and available_value is distinct from story.available_at)))
        or (accepts_value and activity_value is null) then
        raise exception '활동과 만날 시간을 확인해 주세요.';
      end if;
      if kind_value='TEXT' then
        if body->>'photo' is not null then
          begin
            image_value:=app_private.story_jpeg(decode(body->>'photo','base64'));
          exception when invalid_parameter_value then
            raise exception '사진을 다시 선택해 주세요.';
          end;
          if image_value is null then raise exception '사진을 다시 선택해 주세요.'; end if;
        elsif not (body ? 'photo') and story.kind='TEXT' and story.text is not null and story.expires_at>t then
          image_value:=story.photo;
        end if;
        if note='' and image_value is not null then note:='일상 사진'; end if;
      elsif body ? 'photo' then raise exception '일상 스토리에 사진을 올릴 수 있어요.';
      end if;
    end if;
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
      and (story.kind,story.text,story.scope,story.intensity,story.v7,story.activity_id,story.purpose,story.available_at,
        story.duration_minutes,story.budget_max,story.accepts_proposals,story.photo) is not distinct from
        (kind_value,note,audience,strength,v7_request,activity_value,purpose_value,available_value,duration_value,budget_value,accepts_value,image_value);
    if not unchanged then
      if ((v7_request or expected_version is not null) and story.version::text is distinct from expected_version)
        or (((story.text is not null and story.expires_at>t and (story.kind<>kind_value or story.v7<>v7_request)) or expected is not null)
          and (story.id::text is distinct from expected or story.text is null or story.expires_at<=t)) then
        raise exception '스토리가 바뀌었어요. 다시 확인해 주세요.';
      end if;
      insert into app_private.social_stories as s(user_id,text,scope,kind,intensity,created_at,expires_at,v7,activity_id,purpose,
        available_at,duration_minutes,budget_max,accepts_proposals,photo)
        values(uid,note,audience,kind_value,strength,t,t+lifetime,v7_request,activity_value,purpose_value,
          available_value,duration_value,budget_value,accepts_value,image_value)
        on conflict(user_id) do update set text=excluded.text,scope=excluded.scope,kind=excluded.kind,intensity=excluded.intensity,
          v7=excluded.v7,activity_id=excluded.activity_id,purpose=excluded.purpose,available_at=excluded.available_at,
          duration_minutes=excluded.duration_minutes,budget_max=excluded.budget_max,accepts_proposals=excluded.accepts_proposals,photo=excluded.photo,
          version=excluded.version,
          id=case when s.text is null or s.expires_at<=t or (s.kind,s.v7)<>(excluded.kind,excluded.v7) then excluded.id else s.id end,
          created_at=case when s.text is null or s.expires_at<=t or (s.kind,s.v7)<>(excluded.kind,excluded.v7) then t else s.created_at end,
          expires_at=case when s.text is null or s.expires_at<=t or (s.kind,s.v7)<>(excluded.kind,excluded.v7) then excluded.expires_at else s.expires_at end;
    end if;
  elsif action in ('clear','clear_v7') then
    perform app_private.limit_action(uid,'story_write',6);
    update app_private.social_stories set text=null,version=gen_random_uuid(),photo=null,accepts_proposals=false,
      activity_id=null,available_at=null,duration_minutes=null,budget_max=null,purpose=null
      where user_id=uid and text is not null and (v7_request or not v7)
      and (not v7_request or (expected is not null and expected_version is not null))
      and (expected is null or id::text=expected) and (expected_version is null or version::text=expected_version);
    if not found and exists(select 1 from app_private.social_stories where user_id=uid and text is not null and expires_at>t) then
      raise exception '스토리가 바뀌었어요. 다시 확인해 주세요.';
    end if;
  elsif action in ('report','report_v7') then
    perform app_private.limit_action(uid,'story_report',6);
    target:=(body->>'id')::uuid;
    category:=body->>'category';
    if category is null or category not in ('스팸','성희롱','개인정보 침해','괴롭힘 및 기타') then
      raise exception '신고 사유를 선택해 주세요.';
    end if;
    card:=case when v7_request then app_private.story_v7_visible(uid,target) else app_private.story_visible(uid,target) end;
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
  if v7_request then
    return jsonb_build_object('now',t,'story',app_private.story_v7_card(story)||jsonb_build_object('scope',story.scope),
      'savedScope',case when story.v7 then story.scope end,'savedVersion',story.version,'canPost',true);
  end if;
  if story.v7 and story.text is not null and story.expires_at>t then
    return jsonb_build_object('now',t,'story',null,'savedScope',null,'canPost',false,'v7Active',true);
  end if;
  return jsonb_build_object('now',t,'story',app_private.story_card(story)||jsonb_build_object('scope',story.scope,'version',story.version),
    'savedScope',story.scope,'canPost',exists(select 1 from public.private_user_data where user_id=uid and social_mode='I'));
end $$;
