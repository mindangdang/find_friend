import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { relative } from 'node:path';
import { projectRoot } from '../../../scripts/local-db.mjs';
import { stackEnvironment } from '../../../scripts/local-env.mjs';

const mode = process.argv[2];
const prefix = mode?.startsWith('browser-') ? 'DONGNE_E2E' : 'DONGNE_TEST';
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
  occupation: 'student', purpose: 'friend', budget: 10000, shareBasics: true, sharePhoto: true, disclosureConsent: true, receive: true };
const status = (slot) => rpc(slot, 'friend_group', 'status');
const wallet = (slot) => rpc(slot, 'friend_points', 'wallet');
const eligibleDemoProfile = () => run(`update public.profiles set gender='여성' where user_id=${quote(uid(1))};`);
const addCandidates = (slots) => run(`begin;
  create temp table spare on commit drop as
    select uid,slot,app_private.clock() verified_at
    from (values ${slots.map((slot) => `(${quote(uid(slot))}::uuid,${slot})`).join(',')}) u(uid,slot);
  insert into auth.users(id,aud,role) select uid,'authenticated','authenticated' from spare;
  insert into public.private_user_data(user_id,birth_date,terms_at,identity_at,face_at,status)
    select uid,(app_private.clock() at time zone 'Asia/Seoul')::date-interval '26 years',
      verified_at,verified_at,verified_at,'ACTIVE' from spare;
  insert into public.identity_verifications(user_id,provider,reference,verified_at)
    select uid,'mock','replacement-identity-'||slot,verified_at from spare;
  insert into public.face_verifications(user_id,provider,reference,verified_at,photo_path)
    select uid,'mock','replacement-face-'||slot,verified_at,'fixture:'||slot from spare;
  insert into public.profiles(user_id,nickname,gender,region,photo_path,bio)
    select uid,'테스트 후보'||slot,'여성','마포구','fixture:'||slot,'' from spare;
  insert into public.user_locations(user_id,point,region)
    select uid,app_private.points(126.917,37.556),'마포구' from spare;
  commit;`);
const prepare = () => {
  assert.equal(status(1).state, 'IDLE');
  eligibleDemoProfile();
  const interest = run('select min(id) from public.interests;');
  rejected(1, 'friend_group', 'join', { ...profile, interests: ['unknown'] }, '관심사');
  const joined = rpc(1, 'friend_group', 'join', { ...profile, interests: [interest, interest] });
  assert.equal(joined.state, 'WAITING');
  assert.deepEqual(joined.prefs.interests, [interest]);
  for (const slot of [2, 3, 4]) rpc(slot, 'friend_group', 'join', profile);
  assert.equal(rpc(1, 'friend_group', 'refresh').state, 'PROPOSED');
  const offer = status(1).offer;
  // Exercise upgrade behavior using a pending offer with terms that predate V11.3.
  run(`update app_private.friend_group_matches set activation_v113=false where id=${quote(offer)};
    update app_private.friend_group_queue set disclosure_at=null,share_photo=false,share_basics=(uid=${quote(uid(2))})
    where match=${quote(offer)};`);
  return offer;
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
  const definitions = ref ? execFileSync('git', ['show', `${ref}:infrastructure/supabase/migrations/202612090083_friend_group_preferences.sql`],
    { cwd: projectRoot, encoding: 'utf8' }) : '';
  const baseline = definitions.match(/create or replace function app_private\.friend_match_batch\(\)[\s\S]+?\nend \$\$;/)?.[0];
  if (ref) assert.ok(baseline, 'Historical matching function is missing');
  const fixtures = [...sizes.map((size) => ({ size, sparse: false })), { size: 30, sparse: true }];
  const samples = Number(process.env.DONGNE_MATCH_SAMPLES ?? 5);
  assert.ok(Number.isInteger(samples) && samples >= 1 && samples <= 25);
  const benchmark = (label, definition, sql) => {
    const results = Array.from({ length: samples }, () => JSON.parse(run(`begin;\n${definition}\n${sql}\nrollback;`)));
    const times = results.map((item) => item.jobMs).sort((a, b) => a - b);
    const per = (fraction) => times[Math.ceil(fraction * times.length) - 1];
    console.log(label, JSON.stringify({ ...results[0], samples, p50: per(.5), p95: per(.95) }));
  };
  for (const { size, sparse } of fixtures) {
    const sql = dataset.replaceAll(':pool_size', String(size)).replaceAll(':sparse', String(sparse));
    if (baseline) benchmark('V11.2', baseline, sql);
    benchmark('V11.3', '', sql);
  }
} else if (mode === 'browser-profile') {
  eligibleDemoProfile();
} else if (mode === 'browser-setup') {
  const offer = prepare();
  for (const slot of [2, 3, 4]) rpc(slot, 'friend_group', 'accept', { id: offer });
} else if (mode === 'browser-contact-match') {
  const offer = prepare();
  for (const slot of [1, 2, 3, 4]) rpc(slot, 'friend_group', 'accept', { id: offer });
  const room = status(1).room;
  rpc(1, 'friend_points', 'interest', { scope: 'friend_group', id: room, peer: uid(2), message: '다음 주 산책을 같이 해요.' });
  const [request] = rpc(2, 'activity_connections', 'inbox');
  rpc(2, 'activity_connections', 'accept', { id: request.id });
} else if (mode === 'browser-legacy-activity') {
  run(`update app_private.friend_group_activities set deposit_required=false where proposer=${quote(uid(1))} and title='산책';`);
} else if (mode === 'browser-checkin-clock' || mode === 'browser-checkin-closed') {
  const detail = run(`select jsonb_build_object('latitude',extensions.st_y(v.point::extensions.geometry),
    'longitude',extensions.st_x(v.point::extensions.geometry),'starts',p.starts_at)
    from app_private.v7_proposals p join app_private.v7_venues v on p.venue=v.id
    where p.friend_activity is not null and p.status='CONFIRMED' order by p.created_at desc limit 1;`);
  const coordinates = JSON.parse(detail);
  const offset = mode === 'browser-checkin-closed' ? 2 : 0;
  run(`update app_private.runtime set test_now=${quote(coordinates.starts)}::timestamptz+make_interval(hours=>${offset});`);
  console.log(JSON.stringify({ latitude: coordinates.latitude, longitude: coordinates.longitude }));
} else if (mode === 'browser-refund-error') {
  run(`create function app_private.test_fail_mock_refund() returns trigger language plpgsql as $$
    begin
      if old.refunded_at is null and new.refunded_at is not null then raise exception '테스트 보증금 반환 실패'; end if;
      return new;
    end $$;
    create trigger test_fail_mock_refund before update of refunded_at on app_private.v7_mock_deposits
      for each row execute function app_private.test_fail_mock_refund();`);
} else if (mode === 'browser-refund-retry') {
  run('drop trigger test_fail_mock_refund on app_private.v7_mock_deposits; drop function app_private.test_fail_mock_refund();');
} else if (mode === 'browser-match-deadline') {
  run(`begin;
    select app_private.lock_state();
    update app_private.runtime set test_now=app_private.clock()+interval '49 hours';
    select app_private.friend_match_batch();
    commit;`);
} else if (mode === 'activation') {
  run("update app_private.runtime set test_now=statement_timestamp()-interval '2 hours';");
  rejected(1, 'friend_group', 'join', profile, '프로필 사진과 기본 정보');
  eligibleDemoProfile();
  rejected(1, 'friend_group', 'join', { ...profile, disclosureConsent: false }, '그룹원 공개에 동의');
  for (const slot of [1, 2, 3]) assert.equal(rpc(slot, 'friend_group', 'join', profile).state, 'WAITING');
  assert.equal(run('select app_private.friend_match_batch();'), '0');
  addCandidates([5, 6]);
  for (const slot of [4, 5, 6]) rpc(slot, 'friend_group', 'join', profile);
  assert.equal(run('select app_private.friend_match_batch();'), '1');
  const slots = [1, 2, 3, 4, 5, 6];
  const proposed = slots.filter((slot) => status(slot).state === 'PROPOSED');
  assert.equal(proposed.length, 4);
  const [first, leaving, ...rest] = proposed;
  const before = status(first);
  const id = { id: before.offer };
  assert.equal(before.v113, true);
  assert.equal(before.intro.length, 0);
  assert.equal(rpc(first, 'friend_group', 'accept', id).state, 'ACCEPTED');
  run("update app_private.runtime set test_now=app_private.clock()+interval '1 hour';");
  assert.equal(rpc(leaving, 'friend_group', 'decline', id).state, 'IDLE');
  const spare = slots.find((slot) => !proposed.includes(slot) && status(slot).state === 'PROPOSED');
  assert.ok(spare);
  assert.equal(status(spare).offer, id.id);
  assert.equal(status(rest[0]).expiresAt, before.expiresAt);
  assert.ok(Date.parse(status(spare).expiresAt) > Date.parse(before.expiresAt));
  assert.equal(status(first).state, 'ACCEPTED');
  assert.equal(status(first).replacements, 1);
  assert.equal(status(first).intro.length, 0);
  for (const slot of [...rest, spare]) rpc(slot, 'friend_group', 'accept', id);
  const group = status(first);
  const room = group.room;
  assert.equal(group.state, 'ACTIVE');
  assert.equal(group.introRequired, true);
  assert.equal(group.intro.length, 3);
  assert.ok(group.intro.every((peer) => peer.age && peer.gender && peer.region && peer.occupation && peer.photo));
  assert.equal(status(leaving).room, null);
  assert.equal(run(as(first, `select public.can_read_group_chat(${quote(room)})`)), 'f');
  rejected(first, 'app_command', 'send_message', { groupId: room, text: '소개 전 메시지' }, '멤버 소개');
  rejected(first, 'friend_group', 'review', { id: room, peer: group.intro[1].id }, '현재 카드');
  for (const peer of group.intro) {
    rpc(first, 'friend_group', 'review', { id: room, peer: peer.id });
    assert.equal(status(first).intro.find(({ id: other }) => other === peer.id).seen, true);
  }
  assert.equal(status(first).introRequired, false);
  assert.equal(status(spare).introRequired, true);
  assert.equal(run(as(first, `select public.can_read_group_chat(${quote(room)})`)), 't');
  assert.ok(rpc(first, 'app_command', 'send_message', { groupId: room, text: '안녕하세요!' }).id);
  for (const peer of status(spare).intro) rpc(spare, 'friend_group', 'review', { id: room, peer: peer.id });
  const interestBody = { scope: 'friend_group', id: room, peer: uid(spare) };
  rejected(first, 'friend_points', 'interest', { ...interestBody, message: ' ' }, '호감 메시지를');
  rpc(first, 'friend_points', 'interest', { ...interestBody, message: '  다음에 함께 산책하고 싶어요.  ' });
  const contact = run(`select id from app_private.activity_introductions where sender=${quote(uid(first))}
    and recipient=${quote(uid(spare))} and context_id=${quote(room)};`);
  const pendingInterest = rpc(spare, 'activity_connections', 'inbox', {}).find(({ id }) => id === contact);
  assert.equal(pendingInterest.body, '다음에 함께 산책하고 싶어요.');
  assert.ok(pendingInterest.photo, 'The active room and current disclosure authorize a photo');
  assert.deepEqual(rpc(spare, 'activity_connections', 'matched_friends'), []);
  rpc(spare, 'activity_connections', 'accept', { id: contact });
  rpc(spare, 'friend_group', 'privacy', { shareBasics: false, sharePhoto: false, receive: true });
  assert.equal(status(spare).room, null);
  assert.ok(!status(first).intro.some((peer) => peer.id === uid(spare)));
  assert.equal(run(as(spare, `select public.can_read_group_chat(${quote(room)})`)), 'f');
  assert.equal(rpc(spare, 'activity_connections', 'conversation', { scope: 'private', context: contact }).context.id, contact);
  const formerMember = rpc(first, 'activity_connections', 'matched_friends').find(({ id }) => id === uid(spare));
  assert.equal(formerMember.chatId, contact);
  assert.equal(formerMember.photo, null, 'The accepted private match cannot retain a withdrawn room photo');
  const pilotRoster = `array[${quote(uid(first))}::uuid,${quote(uid(spare))}::uuid]`;
  const pilot = `app_private.friend_group_pilot(${pilotRoster},app_private.clock()-interval '3 hours',app_private.clock())`;
  assert.equal(run(`select ${pilot};`), '{}');
  assert.equal(run("select has_function_privilege('authenticated','app_private.friend_group_pilot(uuid[],timestamptz,timestamptz)','EXECUTE');"), 'f');
  const counts = JSON.parse(run(`begin;
    update public.identity_verifications set provider='local-pilot-fixture' where user_id=${quote(uid(first))};
    update public.face_verifications set provider='local-pilot-fixture' where user_id=${quote(uid(first))};
    update app_private.runtime set mock=false;
    select ${pilot};
    rollback;`));
  assert.equal(counts.matching.participants, 1);
  assert.equal(counts.matching.applied, 1);
  assert.equal(counts.matching.offered, 1);
  assert.equal(counts.matching.replacements, 1);
  assert.equal(counts.activation.textAuthors, 1);
  assert.equal(counts.outcomes.repeatDenominator, 0);
  const unused = slots.find((slot) => status(slot).state === 'WAITING');
  rpc(unused, 'friend_group', 'cancel');
  addCandidates([91, 92, 93, 94]);
  for (const slot of [91, 92, 93, 94]) rpc(slot, 'friend_group', 'join', profile);
  assert.equal(run('select app_private.friend_match_batch();'), '1');
  const nextOffer = status(91);
  rpc(91, 'friend_group', 'accept', { id: nextOffer.offer });
  run(`update app_private.runtime set test_now=${quote(nextOffer.expiresAt)}; select app_private.friend_match_batch();`);
  assert.equal(status(91).state, 'WAITING');
  for (const slot of [92, 93, 94]) assert.equal(status(slot).state, 'IDLE');
  assert.equal(run(`select count(*) from public.audit_logs
    where entity=${quote(nextOffer.offer)} and event='friend_group_offer_expired';`), '3');
  assert.equal(status(first).room, room);
  console.log('PASS exact four, retained acceptance, per-user deadline, server-sequenced intro and consent withdrawal');
  console.log('PASS pilot aggregates exclude mock identities and deny authenticated access');
  run(readFileSync(new URL('pilot-payments.sql', import.meta.url), 'utf8'));
  console.log('PASS pilot checkout isolation, min roster, GPS reward, refund retry, stale observations and MFA reconciliation');
} else if (!mode) {
  run(readFileSync(new URL('friend-group-first-activity.sql', import.meta.url), 'utf8'));
  run(readFileSync(new URL('friend-group-commitment.sql', import.meta.url), 'utf8'));
  console.log('PASS chosen venue, explicit pair, individual mock deposit, GPS refund, review and deadline');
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
  run(`update app_private.friend_group_activities set deposit_required=false where id=${quote(proposal.id)};`);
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

  const paymentStarts = run("select to_char(app_private.clock()+interval '6 days','YYYY-MM-DD\"T\"HH24:MI:SSOF');");
  const paymentActivity = { ...proposal, id: '93000000-0000-4000-8000-000000000003', minimum: 3,
    options: [paymentStarts] };
  const payment = { id: paymentActivity.id, version: 1, amount: 5000, agreed: true };
  rpc(1, 'friend_activity', 'propose', paymentActivity);
  for (const slot of [1, 2, 3, 4]) rpc(slot, 'friend_activity', 'vote', { room, id: payment.id, choices: [1] });
  rpc(1, 'friend_activity', 'confirm', { room, id: payment.id, option: 1, venueId: 'mangwon' });
  const results = await Promise.all([1, 1, 2, 3].map((slot) =>
    concurrently(as(slot, select('friend_commitment', 'deposit', payment)))));
  assert.ok(results.every((result) => !result.error), 'Simultaneous deposits and retry should complete');
  assert.equal(rpc(1, 'friend_commitment', 'status', payment).funded, 3);
  assert.equal(rpc(4, 'friend_commitment', 'status', payment).deposit, null);
  assert.equal(run(`select count(*) from app_private.v7_mock_deposits where proposal_id=${quote(payment.id)};`), '3');
  assert.equal(rpc(3, 'friend_commitment', 'withdraw', payment).status, 'CANCELLED');
  assert.equal(rpc(1, 'friend_commitment', 'status', payment).deposit, 'REFUNDED');
  assert.equal(rpc(2, 'friend_commitment', 'status', payment).deposit, 'REFUNDED');
  assert.equal(rpc(4, 'friend_commitment', 'status', payment).deposit, null);
  console.log('PASS concurrent individual deposits, duplicate request and withdrawal below quorum');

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
} else {
  assert.fail(`Unknown friend-group fixture: ${mode}`);
}
