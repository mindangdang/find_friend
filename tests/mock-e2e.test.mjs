import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { createClient } from '@supabase/supabase-js';
import { stackEnvironment } from '../scripts/local-env.mjs';

const env = stackEnvironment();
const auth = { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false };
const client = () => createClient(env.API_URL, env.PUBLISHABLE_KEY, { auth });
const fixture = (slot) => '10000000-0000-4000-8000-' + String(slot).padStart(12, '0');
const hour = 3_600_000;

async function data(result) {
  const { data: value, error } = await result;
  if (error) throw new Error([error.code, error.message, error.details, error.hint].filter(Boolean).join(' '));
  return value;
}
async function denied(result, expected = 'P0001') {
  const { error } = await result;
  assert.equal(error?.code, expected, error?.message ?? 'Expected the operation to be denied');
}
const rpc = (actor, name, action, body = {}) => actor.rpc(name, { action, body });
const query = (actor, action, body) => data(rpc(actor, 'app_query', action, body));
const command = (actor, action, body) => data(rpc(actor, 'app_command', action, body));
const rejectCommand = (actor, action, body) => denied(rpc(actor, 'app_command', action, body));

async function seed(slot) {
  const actor = client();
  const response = await fetch(env.API_URL + '/functions/v1/dev-session', {
    method: 'POST', headers: { apikey: env.PUBLISHABLE_KEY, 'content-type': 'application/json' },
    body: JSON.stringify({ slot }),
  });
  assert.equal(response.status, 200, 'Local dev-session');
  const { hash } = await response.json();
  const { user } = await data(actor.auth.verifyOtp({ token_hash: hash, type: 'magiclink' }));
  assert.equal(user.id, fixture(slot));
  return actor;
}

function database(sql, vars = {}) {
  const url = new URL(env.DB_URL);
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname));
  assert.equal(url.port, '54322');
  return execFileSync('psql', ['-X', '-qAt', '-v', 'ON_ERROR_STOP=1',
    ...Object.entries(vars).flatMap(([name, value]) => ['-v', name + '=' + value])], {
    input: sql, encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'],
    env: { ...process.env, PGHOST: url.hostname, PGPORT: url.port, PGUSER: decodeURIComponent(url.username),
      PGPASSWORD: decodeURIComponent(url.password), PGDATABASE: url.pathname.slice(1) },
  }).trim();
}

async function openGroup(owner, others, name) {
  const users = await Promise.all(others.map((actor) => query(actor, 'self')));
  const { id } = await command(owner, 'create_group', { invitees: users.map((user) => user.id), name, description: '로컬 자동화 테스트' });
  for (const actor of others) await command(actor, 'accept_invite', { groupId: id });
  return id;
}

const venue = { place: '테스트 카페', address: '서울 마포구 테스트 장소', lat: 37.555, lon: 126.922 };
async function propose(actor, groupId, startsAt) {
  const { id } = await command(actor, 'propose_meeting', { groupId, title: '이웃 테스트 약속', ...venue, candidates: [startsAt] });
  return id;
}
async function fund(actors, meetingId) {
  const [owner] = actors;
  const { candidates: [{ id: candidateId }] } = await query(owner, 'meeting', { id: meetingId });
  await Promise.all(actors.map((actor) => command(actor, 'vote', { meetingId, candidateId })));
  await command(owner, 'select_candidate', { meetingId, candidateId });
  await Promise.all(actors.map((actor) => command(actor, 'attend', { meetingId })));
}
const pay = (actor, meetingId, key = randomUUID(), fail = false) => command(actor, 'pay', { meetingId, key, fail });
const meeting = (actor, id) => query(actor, 'meeting', { id });
const group = (actor, id) => query(actor, 'group', { id });
const future = async (actor, hours) => new Date(Date.parse((await query(actor, 'self')).now) + hours * hour).toISOString();

test('로컬 Supabase 정책과 가입부터 환불까지의 흐름', { timeout: 120_000 }, async (t) => {
  const [reference, b, c, extra, outsider, admin] = await Promise.all([1, 2, 3, 4, 12, 30].map(seed));
  const a = client();
  let aId;
  let groupId;
  let meetingId;
  const actors = [a, b, c];

  await t.test('추천 및 RLS 경계', async () => {
    const self = await query(reference, 'self');
    assert.equal(self.active, true);
    const rows = await query(reference, 'recommendations');
    const match = (n) => rows.find((row) => row.id === fixture(n));
    assert.equal(match(5)?.age - self.age, 3);
    assert.equal(match(7)?.minutes, 90);
    for (const n of [6, 8, 9, 10, 11]) {
      assert.equal(match(n), undefined, 'Unexpected recommendation ' + n);
      assert.equal(await query(reference, 'profile', { id: fixture(n) }), null);
      assert.deepEqual(await data(reference.from('profiles').select('user_id').eq('user_id', fixture(n))), []);
    }
    assert.equal(database("select minutes from public.transit_time_cache where from_id=:'from' and to_id=:'to';",
      { from: fixture(8), to: fixture(1) }), '91');
    await denied(reference.from('user_locations').select('point'), '42501');
    await denied(reference.from('private_user_data').update({ status: 'ACTIVE' }).eq('user_id', fixture(1)), '42501');
    await denied(reference.from('meeting_checkins').select('checked_at'), '42501');
    await denied(reference.rpc('record_identity', { uid: fixture(1), provider: 'test', ref: 'no', birthday: '2000-01-01' }), '42501');
  });

  await t.test('새 계정에서 인증 및 프로필 등록', async () => {
    const { user } = await data(a.auth.signInAnonymously());
    aId = user.id;
    assert.equal((await query(a, 'self')).active, false);
    assert.equal((await query(a, 'self')).socialMode, null);
    await denied(rpc(a, 'app_query', 'recommendations'));
    await rejectCommand(a, 'social_preferences', { mode: 'ENFP' });
    await command(a, 'social_preferences', { mode: 'I' });
    const chosen = await query(a, 'self');
    assert.equal(chosen.socialMode, 'I');
    assert.equal(chosen.terms, false);
    assert.equal(chosen.active, false);
    await command(a, 'social_preferences', { mode: 'E' });
    await rejectCommand(a, 'mock_face', { photo: 'fixture:1' });
    await command(a, 'terms');
    await command(a, 'mock_identity');
    await rejectCommand(a, 'mock_face', { photo: 'unverified.jpg' });
    await command(a, 'mock_face', { photo: 'fixture:1' });
    await rejectCommand(a, 'set_location', { region: '서울 마포구 123번지', ...venue });
    await command(a, 'set_location', { region: '마포구', ...venue });
    await command(a, 'save_profile', { nickname: '새 산책 친구', gender: '미공개', bio: '동네 카페를 좋아해요.', interests: ['coffee', 'walk'] });
    assert.equal((await query(a, 'self')).active, true);
    assert.equal((await query(a, 'self')).socialMode, 'E');
    assert.ok((await query(a, 'recommendations')).find(({ id }) => id === fixture(2)));
  });

  try {
    await t.test('모드 전환, 수신 중지, 추천·프로필 범위 및 기존 초대 응답', async () => {
      const preferences = (actor, body) => command(actor, 'social_preferences', body);
      const invitees = [fixture(2), fixture(4)];
      const request = { invitees, name: '모드 테스트 모임', description: '초대 공개 범위 확인' };
      const matches = async () => (await query(a, 'recommendations')).map(({ id }) => id);
      const rowsFor = (actor, id) => data(actor.from('profiles').select('user_id').eq('user_id', id));
      const originalGroups = await query(b, 'groups');
      const originalMeetings = await query(b, 'meetings');
      const originalDeposits = await query(b, 'deposits');
      assert.ok(originalGroups.length && originalMeetings.length && originalDeposits.length);
      try {
        await rejectCommand(admin, 'create_group', request);
        assert.equal((await query(admin, 'self')).socialMode, null);
        assert.ok((await matches()).includes(fixture(4)));
        await preferences(extra, { acceptingInvites: false });
        await rejectCommand(extra, 'social_preferences', { acceptingInvites: 'yes' });
        assert.ok(!(await matches()).includes(fixture(4)));
        assert.equal(await query(a, 'profile', { id: fixture(4) }), null);
        assert.deepEqual(await rowsFor(a, fixture(4)), []);
        await rejectCommand(a, 'create_group', request);
        await preferences(extra, { mode: 'E' });
        assert.equal((await query(extra, 'self')).acceptingInvites, false);
        assert.ok(!(await matches()).includes(fixture(4)));
        await preferences(extra, { mode: 'I', acceptingInvites: true });
        await rejectCommand(a, 'create_group', { ...request, invitees: [fixture(4), fixture(4)] });

        assert.equal(await query(extra, 'profile', { id: aId }), null);
        const { id } = await command(a, 'create_group', request);
        await command(a, 'invite', { groupId: id, userId: fixture(4) });
        assert.equal((await group(a, id)).pendingCount, 2);
        const invite = (await query(extra, 'invites')).find((row) => row.id === id);
        assert.equal(invite.senderProfile.id, aId);
        assert.equal(invite.senderProfile.minutes > 0, true);
        assert.deepEqual(invite.members, []);
        assert.equal((await query(extra, 'profile', { id: aId })).id, aId);
        assert.deepEqual(await rowsFor(extra, aId), [{ user_id: aId }]);
        assert.equal(await group(extra, id), null);
        await denied(rpc(extra, 'app_query', 'group_candidates', { id }));

        await preferences(a, { mode: 'I' });
        await preferences(b, { mode: 'E' });
        assert.deepEqual(await matches(), []);
        await rejectCommand(a, 'create_group', request);
        await command(b, 'accept_invite', { groupId: id });
        assert.equal((await group(a, id)).memberCount, 2);
        await preferences(extra, { acceptingInvites: false });
        await command(extra, 'decline_invite', { groupId: id });
        assert.equal((await group(a, id)).declinedCount, 1);
        assert.equal(await query(extra, 'profile', { id: aId }), null);
        assert.deepEqual(await rowsFor(extra, aId), []);
        await rejectCommand(extra, 'accept_invite', { groupId: id });
        await rejectCommand(a, 'invite', { groupId: id, userId: fixture(4) });
        assert.ok((await query(a, 'group_candidates', { id })).some(({ id: candidate }) => candidate === fixture(3)));
        await command(a, 'invite', { groupId: id, userId: fixture(3) });
        await command(c, 'accept_invite', { groupId: id });
        assert.equal((await group(a, id)).canChat, true);
        assert.ok((await query(b, 'groups')).some((row) => row.id === id));
        for (const row of originalGroups) assert.ok((await group(b, row.id))?.id);
        assert.deepEqual((await query(b, 'meetings')).map((row) => row.id), originalMeetings.map((row) => row.id));
        assert.deepEqual(await query(b, 'deposits'), originalDeposits);
        await preferences(a, { mode: 'E' });
        assert.ok((await matches()).includes(fixture(3)));
      } finally {
        await preferences(a, { mode: 'E' });
        await preferences(b, { mode: 'I', acceptingInvites: true });
        await preferences(extra, { mode: 'I', acceptingInvites: true });
      }
    });

    await t.test('3명 승인 후 실시간 단체 채팅, 비회원 차단 및 1:1 금지', async () => {
      await rejectCommand(a, 'create_group', { name: '두 명', description: '', invitees: [fixture(2)] });
      await rejectCommand(a, 'create_dm', { userId: fixture(2) });
      ({ id: groupId } = await command(a, 'create_group', { name: '테스트 산책 모임', description: '가상 친구들과 산책', invitees: [fixture(2), fixture(3)] }));
      assert.ok((await query(b, 'invites')).some(({ id }) => id === groupId));
      await command(b, 'accept_invite', { groupId });
      assert.equal((await group(a, groupId)).status, 'FORMING');
      await rejectCommand(a, 'send_message', { groupId, text: '아직 활성화 전' });
      await command(c, 'accept_invite', { groupId });
      assert.equal((await group(a, groupId)).status, 'ACTIVE');
      assert.equal((await group(a, groupId)).memberCount, 3);
      const channel = b.channel('test-chat:' + groupId);
      let deliver;
      const event = new Promise((resolve) => { deliver = resolve; });
      const text = '첫 만남 전에 인사합니다! ' + randomUUID();
      const observed = [];
      channel.on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages', filter: 'group_id=eq.' + groupId }, (payload) => {
        observed.push({ kind: payload.new.kind, matchingBody: payload.new.body === text });
        if (payload.new.body === text) deliver(payload);
      });
      let timeout;
      try {
        await new Promise((resolve, reject) => {
          timeout = setTimeout(() => reject(new Error('Realtime PostgreSQL subscribe timeout')), 12_000);
          channel.on('system', {}, ({ extension, status, message }) => {
            if (extension !== 'postgres_changes') return;
            if (status === 'ok') resolve();
            if (status === 'error') reject(new Error(message));
          });
          channel.subscribe((status) => {
            if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') reject(new Error(status));
          });
        });
        clearTimeout(timeout);
        const { id } = await command(a, 'send_message', { groupId, text });
        const visible = await data(b.from('messages').select('id,body').eq('id', id).single());
        assert.equal(visible.body, text);
        const payload = await Promise.race([event, new Promise((_, reject) => {
          timeout = setTimeout(() => reject(new Error('Realtime INSERT timeout; observed ' + JSON.stringify(observed))), 12_000);
        })]);
        assert.equal(payload.new.id, id);
        await command(b, 'send_message', { groupId, replyId: id, text: '반가워요!' });
        assert.deepEqual(await data(outsider.from('messages').select('id').eq('group_id', groupId)), []);
        await denied(rpc(outsider, 'app_query', 'chat', { id: groupId }));
        await rejectCommand(outsider, 'send_message', { groupId, text: '권한 없음' });
      } finally {
        clearTimeout(timeout);
        await b.removeChannel(channel);
      }
    });

    await t.test('일정 투표, 중복 결제, GPS 경계, 세 명 체크인과 환불', async () => {
      meetingId = await propose(a, groupId, await future(a, 2));
      const { candidates: [{ id: candidateId }] } = await meeting(a, meetingId);
      await rejectCommand(a, 'select_candidate', { meetingId, candidateId });
      await fund(actors, meetingId);
      const failedKey = randomUUID();
      assert.equal((await pay(a, meetingId, failedKey, true)).status, 'FAILED');
      assert.equal((await pay(a, meetingId, failedKey)).status, 'FAILED');
      const successfulKey = randomUUID();
      const attempts = await Promise.all([pay(a, meetingId, successfulKey), pay(a, meetingId, successfulKey)]);
      assert.ok(attempts.every(({ status }) => status === 'HELD'));
      await pay(b, meetingId);
      assert.equal((await meeting(a, meetingId)).status, 'FUNDING');
      await pay(c, meetingId);
      assert.equal((await meeting(a, meetingId)).status, 'CONFIRMED');
      await rejectCommand(a, 'mock_checkin', { meetingId });
      await command(a, 'clock', { meetingId });
      const measuredAt = (await query(a, 'self')).now;
      await rejectCommand(a, 'checkin', { meetingId, lat: venue.lat + 0.01, lon: venue.lon, accuracy: 8, measuredAt });
      await rejectCommand(a, 'checkin', { meetingId, lat: venue.lat, lon: venue.lon, accuracy: 51, measuredAt });
      assert.equal((await command(a, 'checkin', { meetingId, lat: venue.lat + 0.0001, lon: venue.lon, accuracy: 8, measuredAt })).status, 'CHECKED_IN');
      await command(a, 'mock_checkin', { meetingId });
      await command(b, 'mock_checkin', { meetingId });
      assert.equal((await meeting(a, meetingId)).status, 'CONFIRMED');
      await command(c, 'mock_checkin', { meetingId });
      assert.equal((await group(a, groupId)).status, 'VERIFIED');
      assert.equal((await meeting(a, meetingId)).status, 'VERIFIED');
      assert.ok((await Promise.all(actors.map((actor) => meeting(actor, meetingId)))).every(({ myDeposit, amount }) => myDeposit === 'REFUNDED' && amount === 5000));
      assert.equal(database(`
        select count(*) filter (where kind='PAY' and p.status='SUCCEEDED') || ':' || count(*) filter (where kind='REFUND')
          from public.payment_transactions p join public.deposits d on p.deposit_id=d.id where d.meeting_id=:'m' and d.user_id=:'u';
        select count(*) from public.meeting_checkins where meeting_id=:'m';`, { m: meetingId, u: aId }), '1:1\n3');
    });

    await t.test('정상 취소 환불과 일정 변경 시 새 투표 및 재동의', async () => {
      const id = await propose(a, groupId, await future(a, 72));
      await fund(actors, id);
      await Promise.all(actors.map((actor) => pay(actor, id)));
      await command(b, 'cancel_attendance', { meetingId: id });
      assert.equal((await meeting(b, id)).myDeposit, 'REFUNDED');
      assert.equal((await meeting(b, id)).status, 'CANCELLED');
      const revise = await propose(a, groupId, await future(a, 72));
      await fund(actors, revise);
      await pay(a, revise);
      await command(a, 'revise_meeting', { meetingId: revise, title: '바뀐 일정', ...venue, candidates: [await future(a, 73)] });
      const next = await meeting(a, revise);
      assert.equal(next.version, 2);
      assert.equal(next.myDeposit, null);
      assert.equal(next.candidates[0].votes, 0);
      await rejectCommand(a, 'attend', { meetingId: revise });
      assert.ok((await query(a, 'deposits')).some((item) => item.meetingId === revise && item.version === 1 && item.status === 'REFUNDED'));
    });

    await t.test('GPS 장애를 심사로 보내고 참석자 환불과 독립 처리', async () => {
      const id = await propose(a, groupId, await future(a, 2));
      await fund(actors, id);
      await Promise.all(actors.map((actor) => pay(actor, id)));
      await command(a, 'clock', { meetingId: id });
      await command(a, 'mock_checkin', { meetingId: id });
      await command(b, 'mock_checkin', { meetingId: id });
      await command(a, 'clock', { minutes: 61 });
      assert.equal((await meeting(a, id)).status, 'CLOSED');
      assert.equal((await meeting(a, id)).myDeposit, 'REFUNDED');
      assert.equal((await meeting(b, id)).myDeposit, 'REFUNDED');
      assert.equal((await meeting(c, id)).myDeposit, 'UNDER_REVIEW');
      await command(c, 'dispute', { meetingId: id, version: 1, reason: 'GPS 수신에 실패했어요.' });
      await denied(rpc(c, 'app_query', 'moderation'));
      const depositId = (await query(c, 'deposits')).find((row) => row.meetingId === id).id;
      const dispute = (await query(admin, 'moderation')).disputes.find(({ deposit_id }) => deposit_id === depositId);
      assert.ok(dispute);
      await command(admin, 'review_dispute', { id: dispute.id, decision: 'RESOLVED' });
      assert.equal((await meeting(c, id)).myDeposit, 'REFUNDED');
    });

    await t.test('14일 만료 후 읽기 전용 전환', async () => {
      const id = await openGroup(a, [b, c], '첫 만남 만료 테스트');
      const row = await group(a, id);
      assert.equal(Date.parse(row.deadline) - Date.parse(row.activatedAt), 14 * 24 * hour);
      const statuses = database(`
        begin;
        update app_private.runtime set test_now=(select deadline from public.groups where id=:'g')-interval '1 second';
        select app_private.maintenance();
        select status from public.groups where id=:'g';
        update app_private.runtime set test_now=(select deadline from public.groups where id=:'g');
        select app_private.maintenance();
        select status || ':' || app_private.open_group(id)::text from public.groups where id=:'g';
        rollback;`, { g: id });
      assert.deepEqual(statuses.split('\n').filter(Boolean), ['ACTIVE', 'EXPIRED:false']);
    });
  } finally {
    await command(reference, 'clock', { reset: true });
  }
});
