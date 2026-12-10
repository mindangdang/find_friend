begin;
do $$
declare
  host constant uuid:='10000000-0000-4000-8000-000000000001';
  attendee constant uuid:='10000000-0000-4000-8000-000000000002';
  newcomer constant uuid:='10000000-0000-4000-8000-000000000003';
  venue_id constant uuid:='50000000-0000-4000-8000-000000000001';
  gid uuid:=gen_random_uuid(); mid uuid:=gen_random_uuid(); lightning uuid:=gen_random_uuid();
  photo uuid:=gen_random_uuid(); old_message uuid:=gen_random_uuid(); joined_message uuid:=gen_random_uuid();
  t timestamptz:=app_private.clock(); snapshot jsonb; entry jsonb; place_point extensions.geography;
  read_body jsonb:=jsonb_build_object('groupId',gid);
begin
  place_point:=app_private.points(126.89,37.55);
  insert into public.groups(id,creator,name,description,status,created_at,activated_at,first_verified_at)
    values(gid,host,'그룹 기록 테스트','가입 전에 볼 수 있는 소개','VERIFIED',t-interval '10 days',t-interval '9 days',t-interval '7 days');
  insert into public.group_members(group_id,user_id,joined_at) values
    (gid,host,t-interval '10 days'),(gid,attendee,t-interval '9 days');
  insert into public.group_invitations(group_id,invitee,sender,created_at) values(gid,newcomer,host,t-interval '1 hour');
  insert into public.messages(id,group_id,author,body,created_at)
    values(old_message,gid,host,'비공개 이전 메시지',t-interval '2 days');
  insert into public.meetings(id,group_id,proposer,title,place,address,point,created_at,starts_at,status,verified_at,closed_at,deposit_amount)
    values(mid,gid,host,'공원 산책','표시 금지 위치명','표시 금지 주소',app_private.points(127.12,37.62),t-interval '8 days',
      t-interval '7 days','CLOSED',t-interval '7 days',t-interval '6 days',977777);
  insert into app_private.meeting_activities(meeting_id,title,place,address,public_point)
    select mid,'공원 산책',name,address,place_point from app_private.lightning_venues v where v.id=venue_id;
  insert into public.meeting_participants values(mid,host,1,'CHECKED_IN'),(mid,attendee,1,'NO_SHOW');
  insert into public.meeting_checkins(meeting_id,user_id,version,checked_at) values(mid,host,1,t-interval '7 days');
  insert into app_private.group_memories(meeting_id,owner_id,note,revisit) values(mid,host,'다시 걷고 싶어요',true);
  insert into app_private.meeting_followups(meeting_id,user_id,answer) values(mid,host,'enough');
  insert into app_private.memory_photos(id,meeting_id,owner_id,status,group_shared) values(photo,mid,host,'READY',false);
  insert into app_private.lifestyle_fields(user_id,field,value,shared) values(host,'schedule','weekdayEvening',true),(host,'drink','often',false)
    on conflict (user_id,field) do update set value=excluded.value,shared=excluded.shared;
  insert into app_private.lightning_meetings(id,group_id,host,request_id,activity,venue_id,venue,address,note,starts_at,respond_by,status,created_at)
    select lightning,gid,host,gen_random_uuid(),'walk',v.id,v.name,v.address,'개인 초대 메모',t-interval '5 days',
      t-interval '5 days 1 hour','COMPLETED',t-interval '6 days'
    from app_private.lightning_venues v where v.id=venue_id;
  insert into app_private.lightning_invitations(meeting_id,recipient,status,updated_at) values(lightning,attendee,'ACCEPTED',t-interval '6 days');
  insert into app_private.lightning_attendance(meeting_id,user_id,affirmed_at)
    values(lightning,host,t-interval '5 days'),(lightning,attendee,t-interval '5 days');
  perform set_config('request.jwt.claim.sub',newcomer::text,true);
  begin
    perform public.group_experience_read('overview',read_body);
    raise exception 'Pre-join requester saw the member journey';
  exception when raise_exception then
    if sqlerrm not like '현재 그룹 구성원만%' then raise; end if;
  end;
  -- The existing invitation reader may expose only its original public introduction.
  assert not (public.app_query('invites')::text like '%다시 걷고 싶어요%');
  assert public.manage_memory_photo(newcomer,null,photo,'read')->>'allowed'='false';
  update public.group_invitations set status='ACCEPTED' where group_id=gid and invitee=newcomer;
  insert into public.group_members(group_id,user_id,joined_at) values(gid,newcomer,t-interval '1 hour');
  insert into public.messages(id,group_id,author,body,created_at,reply_id)
    values(joined_message,gid,host,'가입 후 메시지',t,old_message);

  snapshot:=public.group_experience_read('overview',read_body);
  assert snapshot->>'joinedLater'='true';
  assert snapshot->>'meetings'='1';
  assert jsonb_array_length(snapshot->'memoryMeetings')=1;
  assert snapshot::text like '%weekdayEvening%' and snapshot::text not like '%often%';
  assert snapshot::text not like '%비공개 이전%' and snapshot::text not like '%개인 초대 메모%'
    and snapshot::text not like '%977777%' and snapshot::text not like '%enough%'
    and snapshot::text not like '%표시 금지%';
  entry:=snapshot#>'{memoryMeetings,0}';
  assert entry->>'kind'='regular' and entry->>'note'='다시 걷고 싶어요';
  assert (entry->>'lat')::float8=37.55 and (entry->>'lon')::float8=126.89;
  assert jsonb_array_length(entry->'attendees')=1 and entry#>>'{attendees,0,id}'=host::text;
  assert public.manage_memory_photo(newcomer,mid,null,'list')->'photos'='[]';
  assert public.manage_memory_photo(newcomer,null,photo,'report')->>'allowed'='false';
  assert public.app_query('chat',jsonb_build_object('id',gid))#>>'{0,replyText}' is null;
  assert public.app_query('chat',jsonb_build_object('id',gid))#>>'{0,text}'='가입 후 메시지';
  assert jsonb_array_length(public.app_query('chat',jsonb_build_object('id',gid)))=1;
  assert not public.can_read_group_message_at(gid,host,t-interval '2 days');
  assert public.can_read_group_message_at(gid,host,t);
  set local role authenticated;
  assert not exists(select 1 from public.messages where id=old_message);
  assert exists(select 1 from public.messages where group_id=gid and id=joined_message);
  reset role;

  perform set_config('request.jwt.claim.sub',host::text,true);
  assert jsonb_array_length(public.group_experience_read('overview',read_body)->'memoryMeetings')=2;
  assert public.group_journey_lightning(lightning) is false;
  assert public.group_journey_lightning(lightning,true) is true;
  perform set_config('request.jwt.claim.sub',newcomer::text,true);
  snapshot:=public.group_experience_read('overview',read_body);
  assert jsonb_array_length(snapshot->'memoryMeetings')=2 and snapshot->>'meetings'='1';
  entry:=snapshot#>'{memoryMeetings,0}';
  assert entry->>'kind'='lightning' and entry->>'note' is null;
  assert entry->>'place'=snapshot#>>'{memoryMeetings,1,place}' and entry->>'lat'=snapshot#>>'{memoryMeetings,1,lat}';
  assert jsonb_array_length(entry->'attendees')=1 and entry#>>'{attendees,0,id}'=host::text;

  assert public.manage_memory_photo(host,null,photo,'restore')->>'allowed'='true';
  assert public.manage_memory_photo(newcomer,null,photo,'read')->>'allowed'='true';
  assert public.manage_memory_photo(host,null,photo,'withdraw')->>'allowed'='true';
  assert public.manage_memory_photo(host,null,photo,'read')->>'allowed'='true';
  assert public.manage_memory_photo(newcomer,null,photo,'read')->>'allowed'='false';
  assert public.manage_memory_photo(host,null,photo,'restore')->>'allowed'='true';
  assert public.manage_memory_photo(newcomer,null,photo,'report')->>'allowed'='true';
  assert public.manage_memory_photo(host,null,photo,'delete')->>'allowed'='true';
  assert public.manage_memory_photo(newcomer,null,photo,'read')->>'allowed'='false';

  insert into public.user_blocks(blocker,blocked) values(newcomer,host);
  snapshot:=public.group_experience_read('overview',read_body);
  assert jsonb_array_length(snapshot->'memoryMeetings')=1;
  assert snapshot#>>'{memoryMeetings,0,note}' is null and snapshot#>'{memoryMeetings,0,attendees}'='[]';
  assert not (snapshot->'members' @> jsonb_build_array(jsonb_build_object('id',host)));
  delete from public.user_blocks where blocker=newcomer and blocked=host;
  perform set_config('request.jwt.claim.sub',host::text,true);
  assert public.group_journey_lightning(lightning,false) is false;
  perform set_config('request.jwt.claim.sub',newcomer::text,true);
  assert jsonb_array_length(public.group_experience_read('overview',read_body)->'memoryMeetings')=1;
  update public.group_members set left_at=t where group_id=gid and user_id=newcomer;
  begin
    perform public.group_experience_read('overview',read_body);
    raise exception 'Former member retained group journey access';
  exception when raise_exception then
    if sqlerrm not like '현재 그룹 구성원만%' then raise; end if;
  end;
end $$;
rollback;
