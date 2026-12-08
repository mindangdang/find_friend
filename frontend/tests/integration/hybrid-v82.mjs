import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { relative } from 'node:path';
import { stackEnvironment } from '../../../scripts/local-env.mjs';
import { projectRoot } from '../../../scripts/local-db.mjs';

const mode = process.argv[2];
const measuring = mode === 'benchmark' || mode === 'benchmark-scaled';
const prefix = mode === 'browser-setup' ? 'DONGNE_E2E' : 'DONGNE_TEST';
const setting = (key) => process.env[prefix + '_' + key];
const workdir = realpathSync(setting('STACK_DIR'));
const apiPort = setting('API_PORT');
const dbPort = setting('DB_PORT');
assert.ok(relative(projectRoot, workdir).startsWith('..') && apiPort && apiPort !== '54321' && dbPort && dbPort !== '54322',
  'Use a separate disposable database.');
const pg = new URL(stackEnvironment({ workdir, apiPort, dbPort }).DB_URL);
const env = { ...process.env, PGHOST: pg.hostname, PGPORT: pg.port, PGUSER: decodeURIComponent(pg.username),
  PGPASSWORD: decodeURIComponent(pg.password), PGDATABASE: pg.pathname.slice(1) };
const guard = 'do $$begin assert app_private.mock() and exists(select 1 from app_private.local_fixture_authorization); end$$;';
const literal = (value) => "'" + String(value).replaceAll("'", "''") + "'";
const account = (user) => '10000000-0000-4000-8000-' + String(user).padStart(12, '0');
const psql = (input) => execFileSync('psql', ['-X', '-qAt', '-v', 'ON_ERROR_STOP=1'], {
  input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], env,
}).trim();
const readings = new Map();
function sqlCall(user, label, expression) {
  const asUser = `begin; set local role ${user ? 'authenticated' : 'anon'};
    set local request.jwt.claim.sub=${literal(user ? account(user) : '')};`;
  if (!measuring) return JSON.parse(psql(`${asUser} select coalesce(${expression},'null'::jsonb); commit;`));
  const { data, ms } = JSON.parse(psql(`${asUser}
    with started as materialized (select clock_timestamp() as t),
      result as materialized (select coalesce(${expression},'null'::jsonb) as data,t from started)
    select jsonb_build_object('data',data,'ms',extract(epoch from clock_timestamp()-t)*1000) from result; commit;`));
  if (label) readings.set(label, [...(readings.get(label) ?? []), ms]);
  return data;
}
const call = (user, fn, action, body = {}, label) => sqlCall(user, label,
  `public.${fn}(${literal(action)},${literal(JSON.stringify(body))})`);
const people = (user, action, body, label) => call(user, 'v82_people', action, body, label);
const direct = (user, action, body, label) => call(user, 'v7_proposal', action, body, label);
const partner = (user, action, body) => call(user, 'experience_partner', action, body);
const query = (user, action, id, label) => call(user, 'experience_query', action, id ? { id } : {}, label);
const write = (user, action, body, label) => call(user, 'experience_command', action, body, label);
const ops = (by, program, action, body, label) => write(by, action, { id: program.id, version: program.version, ...body }, label);
const summary = (id) => sqlCall(0, 'summary', `public.experience_summary(${literal(id)})`);
const rejected = (run, expected) => assert.throws(run, (failure) => expected.test(failure.stderr ?? failure.message));
const date = (hours) => new Date(Date.now() + hours * 3_600_000).toISOString();
const clock = (value) => psql(`${guard} update app_private.runtime set test_now=${value ? literal(value) : 'null'};`);
const preferences = { direct: ['friend'], showAge: true, aggregateAge: true, aggregateGender: true };
const supply = (user, kind) => partner(user, 'apply', { kind, name: '가상 공급자 ' + randomUUID().slice(0, 5),
  region: '마포구', introduction: '검사용 공급자 소개', contact: '검사용 연락처' });
const review = ({ id }, status) => partner(30, 'review', { id, status, note: '가상 검토 사유' });
const title = '가상 정기 클라이밍 ' + randomUUID().slice(0, 5);
const create = (user, id, admission = 'APPROVAL_PAYMENT', price = 12000, overrides = {}) => write(user, 'ops_create', {
  partner: id, title, activity: 'climbing', format: 'EXISTING', admission, price, minimum: 1, capacity: 4,
  opensAt: date(-1), closesAt: date(8), description: '입문 암벽 활동', region: '마포구', venue: '가상 실습 장소',
  instructor: '가상 강사', host: '가상 진행자', difficulty: '입문', requirements: '준비물 안내', policy: '가상 환불 기준',
  safety: '가상 안전 안내', paymentNotice: '현장 수납 확인', fixture: true, ...overrides,
});
const schedule = (user, draft) => {
  const first = ops(user, draft, 'ops_session', { startsAt: date(12), endsAt: date(13), agenda: '클라이밍 입문' });
  return ops(user, first, 'ops_session', { startsAt: date(36), endsAt: date(37), agenda: '발 디딤 연습' });
};
const fixture = readFileSync(new URL('v7-fixtures.sql', import.meta.url), 'utf8');
psql(`begin; ${guard} ${fixture} commit;`);
if (mode === 'benchmark-scaled') {
  const scale = readFileSync(new URL('v82-benchmark-fixtures.sql', import.meta.url), 'utf8');
  psql(`begin; ${guard} ${scale} commit;`);
}

try {
  people(2, 'save_settings', preferences);
  const gym = supply(2, 'FACILITY');
  if (mode !== 'browser-setup') {
    rejected(() => create(2, gym.id), /권한/);
    rejected(() => partner(1, 'review', { id: gym.id, status: 'APPROVED' }), /권한/);
  }
  assert.equal(review(gym, 'APPROVED').status, 'APPROVED');
  const program = ops(2, schedule(2, create(2, gym.id)), 'ops_publish');
  if (mode === 'browser-setup') {
    console.log(JSON.stringify({ id: program.id, title, partner: gym.id }));
  } else {
    assert.equal(query(0, 'detail', program.id).partnerName, gym.name);
    assert.deepEqual(query(0, 'detail', program.id).people, []);
    const club = supply(3, 'HOST');
    review(club, 'NEEDS_CHANGES');
    assert.equal(partner(3, 'resubmit', { id: club.id, name: club.name, region: '마포구',
      introduction: '가상 동호회 소개', contact: '가상 연락처' }).status, 'PENDING');
    review(club, 'APPROVED');
    assert.equal(query(3, 'ops_detail', program.id), null);
    assert.deepEqual(query(3, 'ops_list'), []);
    rejected(() => ops(3, program, 'ops_close'), /권한/);
    const setRole = (user, role) => partner(2, 'member', { id: gym.id, user: account(user), role });
    setRole(4, 'INSTRUCTOR');
    setRole(3, 'OPERATOR');
    assert.equal(query(3, 'ops_detail', program.id, 'operator-detail').operatorRole, 'OPERATOR');
    const instructor = query(4, 'ops_detail', program.id);
    assert.equal(instructor.operatorRole, 'INSTRUCTOR');
    assert.ok(!instructor.roster.some((m) => 'amount' in m));
    rejected(() => ops(4, program, 'ops_close'), /권한/);
    rejected(() => ops(4, program, 'ops_payment', { user: account(1), amount: 12000 }), /권한/);
    const apply = (who) => ops(who, program, 'apply', {}, 'apply');
    assert.equal(apply(1).membership.state, 'APPROVAL_PENDING');
    assert.equal(summary(program.id).applicants, 1);
    const pay = () => ops(3, program, 'ops_payment', { user: account(1), amount: 12000 }, 'payment');
    rejected(pay, /결제|참가/);
    ops(3, program, 'ops_approve', { user: account(1) }, 'approve');
    assert.equal(query(1, 'detail', program.id).membership.state, 'PAYMENT_PENDING');
    pay();
    assert.equal(query(1, 'detail', program.id).membership.state, 'CONFIRMED');
    assert.equal(summary(program.id).confirmed, 1);
    assert.equal(summary(program.id).ageBands, null);
    assert.equal(apply(2).membership.state, 'APPROVAL_PENDING');
    ops(2, program, 'ops_reject', { user: account(2) });
    assert.equal(query(2, 'detail', program.id).membership.state, 'REJECTED');
    assert.deepEqual(people(3, 'search', { scope: 'program', scopeId: program.id }), []);
    const invite = ops(2, schedule(2, create(2, gym.id, 'INVITE', 0)), 'ops_publish');
    assert.equal(query(0, 'detail', invite.id), null);
    rejected(() => ops(2, invite, 'ops_invite', { user: account(1) }), /같은 시간/);
    ops(2, invite, 'ops_invite', { user: account(4) });
    assert.equal(query(4, 'detail', invite.id).membership.state, 'OFFERED');
    assert.equal(ops(4, invite, 'accept').membership.state, 'CONFIRMED');
    assert.equal(apply(3).membership.state, 'APPROVAL_PENDING');
    ops(2, program, 'ops_approve', { user: account(3) }, 'approve');
    ops(2, program, 'ops_payment', { user: account(3), amount: 12000 }, 'payment');
    setRole(3, null);
    assert.equal(query(3, 'ops_detail', program.id), null);
    assert.ok(query(0, 'catalog', undefined, 'public-catalog').some((entry) => entry.id === program.id));
    review(gym, 'SUSPENDED');
    assert.equal(query(0, 'detail', program.id), null);
    assert.equal(summary(program.id), null);
    assert.equal(query(4, 'ops_detail', program.id), null);
    assert.equal(query(1, 'detail', program.id).membership.state, 'CONFIRMED');
    assert.equal(review(gym, 'APPROVED').status, 'APPROVED');
    for (const user of [1, 3]) write(user, 'preview', { id: program.id, enabled: true });
    const scoped = { scope: 'program', scopeId: program.id };
    assert.ok(people(1, 'search', scoped).some((entry) => entry.id === account(3)));
    assert.deepEqual(people(1, 'search', { ...scoped, activeOnly: true }), []);
    const firstSession = program.sessions[0];
    ops(2, program, 'ops_close');
    clock(firstSession.endsAt);
    for (const user of [1, 3]) ops(4, program, 'ops_attend', { user: account(user), session: firstSession.id }, 'attend');
    assert.equal(summary(program.id).active30, 2);
    assert.equal(summary(program.id).attended, 2);
    assert.ok(people(1, 'search', { ...scoped, activeOnly: true }).some((entry) => entry.id === account(3)));
    assert.ok(people(1, 'search', { scope: 'attended', scopeId: firstSession.id }).some((entry) => entry.id === account(3)));
    clock(null);
    console.log('PASS supplier review, tenant roles and revocation, approval and payment, invitation and suspended visibility');

    const matches = people(1, 'search', { query: '김서윤', purpose: 'friend' }, 'global-people');
    assert.ok(matches.some((row) => row.id === account(2) && row.direct.includes('friend')));
    assert.deepEqual(people(1, 'search', { person: account(2), region: '범위 외 지역' }), []);
    people(1, 'save', { person: account(2), enabled: true });
    assert.equal(people(1, 'search', { scope: 'saved' })[0].id, account(2));
    const starts = psql("select (date_trunc('day',app_private.clock() at time zone 'Asia/Seoul')+interval '2 days 13 hours') at time zone 'Asia/Seoul';");
    const terms = { direct: true, agreed: true, people: [account(2)], activity: 'coffee', purpose: 'friend', open: false,
      startsAt: new Date(starts).toISOString(), endsAt: new Date(Date.parse(starts) + 3600000).toISOString(),
      venueId: 'mangwon', budget: 0, requestId: randomUUID() };
    rejected(() => direct(1, 'create', { ...terms, agreed: false }), /1:1/);
    rejected(() => direct(1, 'create', { ...terms, purpose: 'dating' }), /조건/);
    rejected(() => direct(1, 'create', { ...terms, open: true }), /1:1/);
    const sent = direct(1, 'create', terms, 'direct-create');
    assert.equal(sent.status, 'PROPOSED');
    assert.equal(sent.canChat, false);
    assert.equal(sent.minPeople, 2);
    assert.equal(direct(1, 'create', terms).id, sent.id);
    rejected(() => direct(1, 'create', { ...terms, requestId: randomUUID() }), /하루/);
    const key = { id: sent.id, version: sent.version };
    assert.equal(direct(3, 'detail', key), null);
    rejected(() => direct(2, 'accept', { ...key, agreed: false }), /조건/);
    const accepted = direct(2, 'accept', { ...key, agreed: true }, 'direct-accept');
    assert.equal(accepted.status, 'CONFIRMED');
    const edited = direct(1, 'edit', { ...terms, ...key, budget: 1000 });
    assert.equal(edited.status, 'PROPOSED');
    assert.equal(direct(2, 'detail', key).myConsent, false);
    rejected(() => direct(2, 'accept', { ...key, agreed: true }), /변경/);
    const newKey = { ...key, version: edited.version };
    assert.equal(direct(2, 'accept', { ...newKey, agreed: true }).status, 'CONFIRMED');
    clock(terms.startsAt);
    for (const actor of [1, 2]) {
      const { nonce } = direct(actor, 'challenge', newKey);
      assert.equal(direct(actor, 'checkin', { ...newKey, nonce, measuredAt: new Date().toISOString(),
        lat: 37.5539, lon: 126.8959, accuracy: 8 }).status, 'CHECKED_IN');
      assert.equal(direct(actor, 'detail', newKey).verified, actor === 2);
    }
    assert.ok(people(1, 'search', { scope: 'friends' }).some((entry) => entry.id === account(2)));
    clock(new Date(Date.parse(terms.endsAt) + 3_600_000).toISOString());
    for (const actor of [1, 2]) assert.equal(call(actor, 'v7_relationship', 'group_interest', { ...newKey, enabled: true }), null);
    console.log('PASS purpose consent, fixed pair, cooldown, idempotency, stale edits, both check-ins and verified friends');

    clock(null);
    const addSession = (draft, hours) => ops(2, draft, 'ops_session', {
      startsAt: date(hours), endsAt: date(hours + 1), agenda: '가상 등반 연습',
    });
    const trial = ops(2, addSession(create(2, gym.id, 'IMMEDIATE', 0, { format: 'TRIAL' }), 18), 'ops_publish');
    for (const user of [1, 3]) {
      assert.equal(ops(user, trial, 'apply').membership.state, 'CONFIRMED');
      write(user, 'preview', { id: trial.id, enabled: true });
    }
    assert.ok(people(1, 'search', { scope: 'program', scopeId: trial.id }).some(({ id }) => id === account(3)));
    const trialSession = trial.sessions[0];
    ops(2, trial, 'ops_close');
    clock(trialSession.endsAt);
    for (const user of [1, 3]) {
      ops(4, trial, 'ops_attend', { user: account(user), session: trialSession.id });
    }
    for (const [user, peer] of [[1, 3], [3, 1]]) {
      write(user, 'after_choice', { id: trialSession.id, peer: account(peer), enabled: true });
      write(user, 'preference', { id: trialSession.id, activity: 'climbing', from: date(48), to: date(120),
        budget: 0, style: 'CONTINUE', mode: 'REQUIRED', peer: account(peer) });
    }
    const followup = ops(2, addSession(addSession(create(2, gym.id, 'AFTER_TRIAL', 0, {
      format: 'FOLLOWUP', source: trial.id, opensAt: date(17), closesAt: date(32),
    }), 72), 96), 'ops_publish');
    assert.equal(query(0, 'detail', followup.id), null);
    rejected(() => ops(2, followup, 'ops_offer', { users: [account(1)] }), /필수 공동 참여/);
    ops(2, followup, 'ops_offer', { users: [account(1), account(3)] }, 'followup-offer');
    ops(1, followup, 'accept');
    assert.notEqual(query(1, 'detail', followup.id).membership.state, 'CONFIRMED');
    assert.equal(ops(3, followup, 'accept').membership.state, 'CONFIRMED');
    assert.equal(query(1, 'detail', followup.id).membership.state, 'CONFIRMED');
    console.log('PASS facility trial, scoped discovery, verified attendance, mutual choice and follow-up enrollment');

    if (measuring) {
      clock(trialSession.endsAt);
      const popular = mode === 'benchmark-scaled' ? psql(`select m.cohort from app_private.experience_members m
        group by m.cohort having count(*)=24 limit 1;`) : program.id;
      if (mode === 'benchmark-scaled') {
        assert.equal(summary(popular).active30, 24);
        assert.deepEqual(summary(popular).ageBands, ['20대', '30대']);
        assert.equal(summary(popular).genders.length, 2);
        assert.ok(query(0, 'catalog').length > 10);
      }
      for (let i = 0; i < 30; i++) {
        people(1, 'search', { query: '김서윤' }, 'global-people');
        people(1, 'search', {}, 'global-people-broad');
        people(1, 'search', { scope: 'program', scopeId: popular }, 'program-people');
        sqlCall(0, 'summary-read', `public.experience_summary(${literal(popular)})`);
        query(2, 'ops_list', undefined, 'operator-list');
        query(2, 'ops_detail', program.id, 'operator-detail');
        query(0, 'catalog', undefined, 'public-catalog');
        query(0, 'detail', program.id, 'anonymous-detail');
      }
      const sizes = psql(`select (select count(*) from public.profiles),(select count(*) from app_private.v82_partners),
        (select count(*) from app_private.v82_partners where kind='FACILITY'),(select count(*) from app_private.experience_programs),
        (select count(*) from app_private.experience_cohorts),(select count(*) from app_private.experience_sessions),
        (select count(*) from app_private.experience_members),(select count(*) from app_private.experience_attendance),
        (select count(*) from app_private.v7_proposals),(select count(*) from app_private.experience_choices);`).split('|').map(Number);
      console.log(JSON.stringify({ sizes, milliseconds: Array.from(readings, ([label, samples]) => {
        const ordered = samples.toSorted((a, b) => a - b);
        const at = (p) => ordered[Math.ceil(ordered.length * p) - 1];
        return { label, n: samples.length, p50: at(0.5), p95: at(0.95) };
      }) }));
    }
  }
} catch (failure) {
  if (failure.stderr) console.error(String(failure.stderr).trim());
  throw failure;
} finally {
  clock(null);
}
