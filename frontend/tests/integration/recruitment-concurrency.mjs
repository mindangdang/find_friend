import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

export async function verifyRecruitmentReservations({ database, seed, fixture, data, rpc, command }) {
  const [owner, applicantA, applicantB] = await Promise.all([1, 5, 12].map(seed));
  const host = fixture(1);
  const groupMembers = [1, 2, 3, 4, 7].map(fixture);
  const members = [...groupMembers, fixture(5), fixture(12)];
  const groups = [randomUUID(), randomUUID()];
  const profileIds = members.map((id) => "'" + id + "'").join(',');
  const groupIds = groups.map((id) => "'" + id + "'").join(',');
  const setForTest = (id) => "select set_config('request.jwt.claim.sub','" + id + "',false);";
  const recruitment = (actor, action, body) => data(rpc(actor, 'group_recruitment', action, body));
  const prefs = database(`
    select jsonb_agg(jsonb_build_object('id',user_id,'mode',social_mode,'accepting',accepting_invites,
      'age',age_tolerance,'travel',max_travel_minutes))
    from public.private_user_data where user_id in (${profileIds});`);
  const markers = database(`select jsonb_build_object('lastAudit',coalesce(max(id),0),'start',clock_timestamp())
    from public.audit_logs;`);

  try {
    const setup = groups.map((groupId) => `
      insert into public.groups(id,creator,name,description,status,activated_at,deadline)
      values('${groupId}','${host}','정원 동시 처리 검증','동시 신청 검증용 모임','ACTIVE',
        app_private.clock()-interval '2 days',app_private.clock()+interval '12 days');
      insert into public.group_members(group_id,user_id,joined_at)
      select '${groupId}',p.user_id,app_private.clock()-interval '2 days'
      from public.profiles p where p.user_id in (${groupMembers.map((id) => "'" + id + "'").join(',')});
      ${groupMembers.map((id) => `${setForTest(id)} select public.group_recruitment('consent',
        '{"groupId":"${groupId}","agreed":true}');`).join('\n')}
      ${setForTest(host)} select public.group_recruitment('settings','{"groupId":"${groupId}","status":"OPEN"}');`).join('\n');

    database(`
      update public.private_user_data set age_tolerance=10,max_travel_minutes=180,accepting_invites=true,
        social_mode=case when user_id='${host}' then 'E' else 'I' end where user_id in (${profileIds});
      ${setup}`);

    for (const [index, groupId] of groups.entries()) {
      const pendingA = await recruitment(applicantA, 'apply', { groupId });
      const approve = (applicationId) => recruitment(owner, 'review', { applicationId, decision: 'approve' });
      const addSecond = index === 0
        ? await recruitment(applicantB, 'apply', { groupId }).then(({ id }) => () => approve(id))
        : () => command(owner, 'invite', { groupId, userId: fixture(12) });

      const outcomes = await Promise.allSettled([approve(pendingA.id), addSecond()]);
      assert.equal(outcomes.filter(({ status }) => status === 'fulfilled').length, 1);
      const reserved = database(`select invitee from public.group_invitations where group_id='${groupId}' and status='PENDING';`);
      assert.ok([fixture(5), fixture(12)].includes(reserved));
      const winner = reserved === fixture(5) ? applicantA : applicantB;
      await command(winner, 'accept_invite', { groupId });
      assert.equal(database(`select app_private.member_count('${groupId}');`), '6');
      assert.equal(database(`select count(*) from public.group_invitations where group_id='${groupId}' and status='PENDING';`), '0');
    }
  } finally {
    database(`
      delete from public.notifications
      where user_id in (${profileIds}) and created_at >= (:'markers'::jsonb->>'start')::timestamptz
        and (path='/group-applications' or path='/groups' and body='정원 동시 처리 검증'
          or path in (${groups.map((id) => "'/group-recruitment-settings/" + id + "'").join(',')}));
      delete from public.audit_logs where id > (:'markers'::jsonb->>'lastAudit')::bigint and (
        entity in (${groupIds}) or entity in (
          select id from app_private.group_join_applications where group_id in (${groupIds})));
      delete from public.groups where id in (${groupIds});
      update public.private_user_data p set social_mode=old.mode,accepting_invites=old.accepting,
        age_tolerance=old.age,max_travel_minutes=old.travel
      from jsonb_to_recordset(:'prefs'::jsonb) old(id uuid,mode text,accepting boolean,age int,travel int)
      where p.user_id=old.id;`, { prefs, markers });
  }
}
