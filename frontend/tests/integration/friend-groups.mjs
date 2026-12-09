import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { relative } from 'node:path';
import { projectRoot } from '../../../scripts/local-db.mjs';
import { stackEnvironment } from '../../../scripts/local-env.mjs';

const mode = process.argv[2];
const prefix = mode === 'browser-setup' ? 'DONGNE_E2E' : 'DONGNE_TEST';
const setting = (key) => process.env[prefix + '_' + key];
const workdir = realpathSync(setting('STACK_DIR'));
const apiPort = setting('API_PORT');
const dbPort = setting('DB_PORT');
assert.ok(relative(projectRoot, workdir).startsWith('..'));
assert.deepEqual([apiPort, dbPort], prefix === 'DONGNE_E2E' ? ['61641', '61642'] : ['61631', '61632']);
const url = new URL(stackEnvironment({ workdir, apiPort, dbPort }).DB_URL);
const env = { ...process.env, PGHOST: url.hostname, PGPORT: url.port, PGUSER: decodeURIComponent(url.username),
  PGPASSWORD: decodeURIComponent(url.password), PGDATABASE: url.pathname.slice(1) };
const args = ['-X', '-qAt', '-v', 'ON_ERROR_STOP=1'];
const run = (input, quiet = false) => execFileSync('psql', args, {
  input, env, encoding: 'utf8', stdio: ['pipe', 'pipe', quiet ? 'pipe' : 'inherit'],
}).trim();
const uid = (slot) => '10000000-0000-4000-8000-' + String(slot).padStart(12, '0');
const quote = (value) => "'" + String(value).replaceAll("'", "''") + "'";
const as = (slot, sql) => `begin; set local role authenticated; set local request.jwt.claim.sub=${quote(uid(slot))}; ${sql}; commit;`;
const select = (rpc, action, body = {}) => `select public.${rpc}(${quote(action)},${quote(JSON.stringify(body))})`;
const rpc = (slot, name, action, body) => JSON.parse(run(as(slot, select(name, action, body))));
const guard = "do $$begin assert app_private.mock() and exists(select 1 from app_private.local_fixture_authorization), 'Disposable fixtures required'; end$$;";
const profile = { consent: true, minAge: 19, maxAge: 40, km: 10, schedule: ['WEEKEND'],
  occupation: 'student', purpose: 'friend', budget: 10000, shareBasics: false, sharePhoto: false, receive: true };
const status = (slot) => rpc(slot, 'friend_group', 'status');
const wallet = (slot) => rpc(slot, 'friend_points', 'wallet');
const prepare = () => {
  assert.equal(status(1).state, 'IDLE');
  const interest = run('select min(id) from public.interests;');
  rejected(1, 'friend_group', 'join', { ...profile, interests: ['unknown'] }, '관심사');
  const joined = rpc(1, 'friend_group', 'join', { ...profile, interests: [interest, interest] });
  assert.equal(joined.state, 'WAITING');
  assert.deepEqual(joined.prefs.interests, [interest]);
  for (const slot of [2, 3, 4]) rpc(slot, 'friend_group', 'join', { ...profile, shareBasics: slot === 2 });
  assert.equal(rpc(1, 'friend_group', 'refresh').state, 'PROPOSED');
  return status(1).offer;
};
const rejected = (slot, name, action, body, message) =>
  assert.throws(() => run(as(slot, select(name, action, body)), true), (error) => String(error.stderr).includes(message));
const concurrently = (input) => new Promise((resolve) => {
  const child = execFile('psql', args, { env }, (error, stdout) => resolve({ error, output: stdout.trim() }));
  child.stdin.end(input);
});

run(guard);
if (mode === 'benchmark') {
  const dataset = readFileSync(new URL('friend-group-benchmark.sql', import.meta.url), 'utf8');
  const sizes = process.argv[3] ? process.argv.slice(3).map(Number) : [10, 30, 100, 500, 1000];
  assert.ok(sizes.every((size) => Number.isInteger(size) && size >= 10 && size <= 5000));
  const ref = process.env.DONGNE_MATCH_BASE_REF;
  const definitions = ref ? execFileSync('git', ['show', `${ref}:infrastructure/supabase/migrations/202612090079_friend_group_matching.sql`],
    { cwd: projectRoot, encoding: 'utf8' }) : '';
  const baseline = definitions.match(/create function app_private\.friend_match_batch\(\)[\s\S]+?\nend \$\$;/)?.[0];
  if (ref) assert.ok(baseline, 'Historical matching function is missing');
  const fixtures = [...sizes.map((size) => ({ size, sparse: false })), { size: 30, sparse: true }];
  for (const { size, sparse } of fixtures) {
    const sql = dataset.replaceAll(':pool_size', String(size)).replaceAll(':sparse', String(sparse));
    if (baseline) console.log('V11', run('begin;\n' + baseline.replace('create function', 'create or replace function') + '\n' + sql + '\nrollback;'));
    console.log('current', run('begin;\n' + sql + '\nrollback;'));
  }
} else if (mode === 'browser-setup') {
  const offer = prepare();
  for (const slot of [2, 3, 4]) rpc(slot, 'friend_group', 'accept', { id: offer });
} else {
  const offer = prepare();
  const id = { id: offer };
  for (const slot of [1, 2, 3]) assert.equal(rpc(slot, 'friend_group', 'accept', id).state, 'ACCEPTED');
  assert.equal(status(1).intro.length, 0);
  assert.equal(wallet(1).balance, 0);
  const group = rpc(4, 'friend_group', 'accept', id);
  assert.equal(group.state, 'ACTIVE');
  assert.equal(wallet(1).balance, 10);
  assert.equal(status(1).intro.length, 3);
  const intro = status(1).intro.find((person) => person.id === uid(2));
  assert.equal(typeof intro.age, 'number');
  assert.equal(intro.photo, null);
  assert.deepEqual(Object.keys(intro).sort(), ['age', 'gender', 'id', 'occupation', 'photo', 'region', 'seen']);
  assert.equal(status(1).intro.find((person) => person.id === uid(3)).age, null);
  const room = group.room;
  const ownerBody = { id: room, peer: uid(2), scope: 'friend_group' };
  const privacy = { shareBasics: false, sharePhoto: false, receive: false };
  rpc(2, 'friend_group', 'privacy', privacy);
  assert.equal(status(1).intro.find((person) => person.id === uid(2)).age, null);
  rejected(1, 'friend_points', 'interest', ownerBody, '현재 이 사람에게');
  assert.equal(wallet(1).balance, 10);
  rpc(2, 'friend_group', 'privacy', { ...privacy, receive: true });
  const interest = as(1, select('friend_points', 'interest', ownerBody));
  const retries = await Promise.all([concurrently(interest), concurrently(interest)]);
  assert.ok(retries.every((result) => !result.error && result.output === 'true'));
  assert.equal(wallet(1).balance, 5);
  assert.equal(wallet(1).entries.filter((entry) => entry.reason === 'interest').length, 1);
  const introId = run(`select id from app_private.activity_introductions where context_id='${room}';`);
  rpc(2, 'activity_connections', 'accept', { id: introId });
  assert.ok(status(1).members.find((person) => person.id === uid(2)).connected);
  assert.throws(() => run(as(1, 'select * from app_private.friend_points'), true),
    (error) => /permission denied/i.test(String(error.stderr)));

  const starts = run("select to_char(app_private.clock()+interval '4 days','YYYY-MM-DD\"T\"HH24:MI:SSOF');");
  const proposal = { room, id: '93000000-0000-4000-8000-000000000001', title: '한강 산책',
    venue: '공원 앞', budget: 0, minutes: 60, minimum: 2, options: [starts] };
  rejected(1, 'friend_activity', 'propose', { ...proposal, peer: uid(3) }, '서로 관심을 확인한');
  assert.equal(rpc(1, 'friend_points', 'program_cost', ownerBody), 0);
  assert.equal(rpc(1, 'friend_points', 'program_cost', { ...ownerBody, peer: uid(3) }), 5);
  rejected(1, 'friend_points', 'program_cost', { ...ownerBody, id: uid(4) }, '함께할 수 있는 상대');
  assert.ok(Array.isArray(rpc(1, 'friend_activity', 'suggest', { room }).interests));
  const message = rpc(1, 'app_command', 'send_message', { groupId: room, text: '주말에 산책할 사람 있나요?' });
  rpc(1, 'app_command', 'send_message', { groupId: room, text: '주말에 산책할 사람 있나요?' });
  assert.equal(wallet(1).balance, 10);
  rpc(2, 'app_command', 'send_message', { groupId: room, text: '응.', replyId: message.id });
  rpc(2, 'app_command', 'send_message', { groupId: room, text: '👍', replyId: message.id });
  assert.equal(wallet(2).entries.filter((entry) => entry.reason === 'reply').length, 1);
  const reward = wallet(2).entries.find((entry) => entry.reason === 'reply');
  const report = run(`insert into public.reports(reporter,target_user,reason,created_at)
    values('${uid(1)}','${uid(2)}','isolated test evidence',app_private.clock()) returning id;`);
  const adjustment = { id: reward.id, report, note: '검토한 신고에 따른 보상 회수' };
  rejected(30, 'friend_points', 'revoke_reward', adjustment, '위반 확인 기록');
  run(`update public.reports set status='RESOLVED' where id='${report}';`);
  const beforeAdjustment = wallet(2).balance;
  assert.equal(rpc(30, 'friend_points', 'revoke_reward', adjustment), true);
  assert.equal(rpc(30, 'friend_points', 'revoke_reward', adjustment), true);
  assert.equal(wallet(2).balance, beforeAdjustment - 1);
  assert.equal(run(`select count(*) from app_private.friend_points where reversed='${reward.id}' and moderation_report='${report}';`), '1');
  const activity = { room, id: proposal.id };
  rpc(1, 'friend_activity', 'propose', { ...proposal, costNote: '음료 각자 결제' });
  rpc(1, 'friend_activity', 'vote', { ...activity, choices: [1] });
  rejected(1, 'friend_activity', 'confirm', { ...activity, option: 1 }, '최소 인원');
  const vote = as(2, select('friend_activity', 'vote', { ...activity, choices: [1] }));
  const votes = await Promise.all([concurrently(vote), concurrently(vote)]);
  assert.ok(votes.every((result) => !result.error && result.output === 'true'));
  assert.equal(run(`select quorum_notified from app_private.friend_group_activities where id='${proposal.id}';`), 't');
  assert.equal(wallet(2).entries.filter((entry) => entry.reason === 'vote').length, 1);
  rpc(1, 'friend_activity', 'confirm', { ...activity, option: 1 });
  assert.equal(rpc(2, 'friend_activity', 'list', { room })[0].confirmed, true);
  assert.equal(rpc(3, 'friend_activity', 'list', { room })[0].confirmed, false);
  assert.equal(rpc(3, 'friend_activity', 'list', { room })[0].costNote, '음료 각자 결제');
  rejected(1, 'friend_activity', 'attend', activity, '현재 활동 상태');
  rpc(2, 'friend_activity', 'withdraw', activity);
  assert.equal(rpc(1, 'friend_activity', 'list', { room })[0].state, 'VOTING');
  assert.deepEqual(rpc(1, 'friend_activity', 'list', { room })[0].choices, [1]);
  assert.deepEqual(rpc(2, 'friend_activity', 'list', { room })[0].choices, []);
  rpc(2, 'friend_activity', 'vote', { ...activity, choices: [1] });
  rpc(1, 'friend_activity', 'confirm', { ...activity, option: 1 });
  assert.equal(wallet(2).entries.filter((entry) => entry.reason === 'confirmed').length, 1);
  const pair = { ...proposal, id: '93000000-0000-4000-8000-000000000002', peer: uid(2) };
  const balance = wallet(1).balance;
  rpc(1, 'friend_activity', 'propose', pair);
  rpc(1, 'friend_activity', 'propose', pair);
  assert.equal(wallet(1).balance, balance);
  assert.ok(!wallet(1).entries.some((entry) => entry.reason === 'pair'));
  assert.ok(rpc(2, 'friend_activity', 'list', { room }).some((entry) => entry.id === pair.id));
  assert.ok(!rpc(3, 'friend_activity', 'list', { room }).some((entry) => entry.id === pair.id));
  rejected(3, 'friend_activity', 'vote', { room, id: pair.id, choices: [1] }, '확인할 수 없는 활동');

  run("begin; " + [1, 2, 3, 4, 5].map((n) =>
    `select app_private.friend_points_record('${uid(4)}','confirmed','cap:${n}',null,null);`).join(' ') + ' commit;');
  assert.equal(wallet(4).balance, 30);
  assert.equal(wallet(4).entries.filter((entry) => entry.reason === 'confirmed').length, 4);

  const previousClock = run('select test_now from app_private.runtime;');
  const attendance = (slot) => rpc(slot, 'friend_activity', 'list', { room }).find((item) => item.id === proposal.id).attendance;
  const earned = wallet(1).balance;
  run(`update app_private.runtime set test_now=${quote(starts)}::timestamptz+interval '2 hours';`);
  rejected(3, 'friend_activity', 'attend', activity, '확정된 참가자');
  rejected(1, 'friend_activity', 'attest', { ...activity, peers: [uid(2)] }, '먼저 내 참석');
  rpc(1, 'friend_activity', 'attend', activity);
  assert.equal(attendance(1), 'SELF');
  rejected(1, 'friend_activity', 'attest', { ...activity, peers: [uid(3)] }, '확정된 참가자');
  rpc(1, 'friend_activity', 'attest', { ...activity, peers: [uid(2)] });
  assert.equal(attendance(2), 'RECEIVED');
  rpc(2, 'friend_activity', 'attend', { ...activity, present: false });
  assert.equal(attendance(2), 'DISPUTED');
  rpc(2, 'friend_activity', 'attend', activity);
  rpc(2, 'friend_activity', 'attest', { ...activity, peers: [uid(1)] });
  assert.equal(attendance(1), 'PEER');
  assert.equal(attendance(2), 'PEER');
  assert.equal(wallet(1).balance, earned);
  run(`update app_private.runtime set test_now=${previousClock ? quote(previousClock) : 'null'};`);

  const wish = { activity: 'tennis', region: '마포구', slot: 'WEEKEND_AM', budget: 10000,
    beginner: true, frequency: 'ONCE', nearby: false, groupRoom: room };
  rpc(1, 'activity_demand', 'save', wish);
  assert.equal(rpc(1, 'activity_demand', 'mine', { groupRoom: room }).length, 1);
  assert.equal(rpc(2, 'activity_demand', 'mine', { groupRoom: room }).length, 0);
  rpc(1, 'activity_demand', 'withdraw', wish);
  assert.equal(rpc(1, 'activity_demand', 'mine', { groupRoom: room }).length, 0);
  rpc(2, 'app_command', 'block', { userId: uid(1) });
  assert.equal(status(2).intro.some((person) => person.id === uid(1)), false);
  assert.equal(run(as(2, `select count(*) from public.messages where id='${message.id}'`)), '0');
  rpc(2, 'app_command', 'leave_group', { groupId: room });
  assert.equal(status(2).state, 'IDLE');
  rejected(2, 'friend_activity', 'list', { room }, '내 친구 그룹');
  assert.equal(rpc(2, 'friend_group', 'join', profile).state, 'WAITING');
  assert.ok(wallet(2).balance >= 10);
  console.log('PASS matching preferences, access, concurrent point writes, free pair proposals, voting, withdrawal, attendance and requeue');
}
