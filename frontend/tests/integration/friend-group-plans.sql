analyze app_private.friend_group_queue;
analyze app_private.friend_points;
analyze public.messages;
analyze app_private.experience_members;
analyze app_private.experience_attendance;

select 'Waiting queue';
explain (analyze, buffers) select uid from app_private.friend_group_queue
where state='WAITING' order by joined_at,uid limit 70;

select 'Point ledger';
explain (analyze, buffers) select id,reason,created_at from app_private.friend_points
where owner='10000000-0000-4000-8000-000000000001' order by created_at desc,id desc limit 20;

select 'Chat history';
explain (analyze, buffers) select id,author,body from public.messages
where group_id='20000000-0000-4000-8000-000000000004'
  and (created_at,id) < (app_private.clock()+interval '1 day','ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)
order by created_at desc,id desc limit 60;

select 'Program enrollment';
explain (analyze, buffers) select cohort,state from app_private.experience_members
where uid='10000000-0000-4000-8000-000000000001';

select 'Program attendance';
explain (analyze, buffers) select session,source from app_private.experience_attendance
where uid='10000000-0000-4000-8000-000000000001';
