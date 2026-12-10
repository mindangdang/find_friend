import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { relative } from 'node:path';
import { promisify } from 'node:util';
import { stackEnvironment } from '../../../scripts/local-env.mjs';
import { projectRoot } from '../../../scripts/local-db.mjs';

const mode = process.argv[2];
const prefix = mode?.startsWith('browser-') ? 'DONGNE_E2E' : 'DONGNE_TEST';
const setting = (key) => process.env[prefix + '_' + key];
const workdir = realpathSync(setting('STACK_DIR'));
const apiPort = setting('API_PORT');
const dbPort = setting('DB_PORT');
assert.ok(relative(projectRoot, workdir).startsWith('..') && apiPort && apiPort !== '54321' && dbPort && dbPort !== '54322',
  'Use a separate disposable database.');
const url = new URL(stackEnvironment({ workdir, apiPort, dbPort }).DB_URL);
const env = { ...process.env, PGHOST: url.hostname, PGPORT: url.port, PGUSER: decodeURIComponent(url.username),
  PGPASSWORD: decodeURIComponent(url.password), PGDATABASE: url.pathname.slice(1) };
const psql = (input) => execFileSync('psql', ['-X', '-qAt', '-v', 'ON_ERROR_STOP=1'], {
  input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], env,
}).trim();
const guard = "do $$begin assert app_private.mock() and exists(select 1 from app_private.local_fixture_authorization), 'Disposable fixtures required'; end$$;";
const literal = (value) => "'" + String(value).replaceAll("'", "''") + "'";
const account = (n) => '10000000-0000-4000-8000-' + String(n).padStart(12, '0');
const timings = new Map();
const transaction = (n, sql) => `begin; set local role ${n ? 'authenticated' : 'anon'};
  set local request.jwt.claim.sub=${literal(n ? account(n) : '')}; ${sql}; commit;`;
const request = (operation, action, body) => `public.experience_${operation}(${literal(action)},${literal(JSON.stringify(body))})`;
const record = (label, duration) => timings.set(label, [...(timings.get(label) ?? []), duration]);
const measure = (expression) => `with t as materialized (select clock_timestamp() as started),
  r as materialized (select ${expression} as payload,t.started from t)
  select jsonb_build_object('payload',payload,'ms',extract(epoch from clock_timestamp()-started)*1000) from r`;

function call(n, operation, action, body = {}) {
  const sql = `coalesce(${request(operation, action, body)},'null'::jsonb)`;
  if (mode !== 'benchmark') return JSON.parse(psql(transaction(n, `select ${sql}`)));
  const result = JSON.parse(psql(transaction(n, measure(sql))));
  const audience = operation === 'query' && action === 'detail' ? (n ? ':authenticated' : ':anonymous') : '';
  record(operation + ':' + action + audience, result.ms);
  return result.payload;
}
const query = (n, action, id) => call(n, 'query', action, id ? { id } : {});
const command = (n, action, body) => call(n, 'command', action, body);
const ops = (program, action, body) => command(30, action, { id: program.id, version: program.version, ...body });
const join = (n, program, action = 'apply') => command(n, action, { id: program.id, version: program.version });
const selectPerson = (n, id, peer, after = false, enabled = true) =>
  command(n, after ? 'after_choice' : 'before_choice', { id, peer: account(peer), enabled });
const preview = (n, id) => command(n, 'preview', { id, enabled: true });
const error = (run, expected) => assert.throws(run, (failure) => expected.test(failure.stderr ?? failure.message));
const exchange = (n, action, body) => JSON.parse(psql(transaction(n,
  `select coalesce(public.program_exchange(${literal(action)},${literal(JSON.stringify(body))}),'null'::jsonb)`)));
const timestamp = (hours) => new Date(start + hours * 3_600_000).toISOString();
const setClock = (value) => psql(`${guard} update app_private.runtime set test_now=${value ? literal(value) : 'null'};`);
const create = (title, activity, price, closes, source, capacity = 4, experiment = 'C', details = {}) => command(30, 'ops_create', {
  title, activity, source, price, minimum: 1, capacity,
  opensAt: mode === 'browser-setup' ? new Date(Date.now() - 3_600_000).toISOString() : timestamp(-1),
  closesAt: timestamp(closes),
  description: '가상의 검증 데이터이며 실제 운영 공급이 아닙니다.', region: '마포구', venue: '가상 실습 장소',
  instructor: '테스트 강사', host: '테스트 진행자', difficulty: '입문', requirements: '준비물 안내',
  policy: '개발용 참가 취소 정책', safety: '개발용 안전 수칙', paymentNotice: '가상 결제를 운영자가 확인합니다.',
  experiment, fixture: true, ...details,
});
const slot = (program, starts, agenda = '입문 활동과 휴식') => ops(program, 'ops_session', {
  startsAt: timestamp(starts), endsAt: timestamp(starts + 1), agenda,
});

psql(guard);
if (mode === 'browser-clock') {
  const value = process.argv[3];
  assert.ok(value === 'reset' || /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value));
  setClock(value === 'reset' ? null : value);
  process.exit(0);
}
const start = Number(psql(`select floor(extract(epoch from
  greatest(now(),coalesce(max(s.ends_at),now())+interval '2 hours'))*1000)::bigint
  from app_private.experience_sessions s join app_private.experience_cohorts c on c.id=s.cohort
  join app_private.experience_programs p on p.id=c.program where p.fixture;`));
if (mode === 'browser-setup') {
  const title = '클라이밍 입문 ' + String(start).slice(-6);
  const trial = ops(slot(create(title, 'climbing', 0, 8, undefined, 3), 12), 'ops_publish');
  // Model two existing groups that each have two active members remaining.
  for (const slots of [[1, 3], [2, 4]]) {
    const people = slots.map((n) => `${literal(account(n))}::uuid`).join(',');
    psql(`do $$
      declare group_id uuid; match_id uuid; roster uuid[]:=array[${people}];
      begin
        insert into public.groups(name,description,status,activated_at)
          values('기존 친구 그룹','공동 프로그램 브라우저 검사','ACTIVE',app_private.clock()) returning id into group_id;
        insert into public.group_members(group_id,user_id,joined_at)
          select group_id,person,app_private.clock() from unnest(roster) person;
        insert into app_private.friend_group_matches(room,state,activation_v113)
          values(group_id,'ACTIVE',false) returning id into match_id;
        insert into app_private.friend_group_queue(uid,state,match,min_age,max_age,km,schedule,occupation,purpose,budget,intro_seen)
          select person,'ACTIVE',match_id,19,40,10,array['WEEKEND'],'student','friend',10000,array_remove(roster,person)
          from unnest(roster) person;
        insert into app_private.friend_group_offers(match,uid) select match_id,person from unnest(roster) person;
      end $$;`);
  }
  const samples = [
    ['어른들의 체육시간', 'fitness', 36, '피구·배드민턴·협동 게임을 돌아가며 해요. 미니 체육대회 뒤 식사는 선택이에요.'],
    ['퇴근 후 태권도', 'fitness', 48, '성인 초보자가 기본자세와 발차기를 배우고 짝과 기술을 연습해요.'],
    ['서울 문화탐험부', 'exhibition', 72, '전시와 팝업스토어를 둘러보고 식사를 하며 기억에 남은 장면을 나눠요.'],
  ];
  for (const [label, activity, hours, agenda] of samples) {
    const program = create(label, activity, 0, hours - 4, undefined, 6, 'C', { description: '개발용 예시. ' + agenda });
    ops(slot(program, hours, agenda), 'ops_publish');
  }
  console.log(JSON.stringify({ id: trial.id, title, startsAt: timestamp(12), endsAt: timestamp(14), slotId: trial.sessions[0].id,
    season: { opensAt: timestamp(13), closesAt: timestamp(32), from: timestamp(34), to: timestamp(104),
      slots: [[timestamp(48), timestamp(49)], [timestamp(96), timestamp(97)]] } }));
  process.exit(0);
}

try {
  setClock(timestamp(0));
  const draft = create('검사 커피 체험', 'coffee', 0, 8, undefined, 3);
  assert.equal(query(0, 'detail', draft.id), null);
  error(() => query(2, 'ops_list'), /권한/);
  error(() => command(2, 'ops_publish', { id: draft.id }), /관리자 권한/);
  error(() => command(30, 'ops_create', { activity: 'coffee', fixture: false }), /운영 모드/);
  error(() => join(0, draft), /permission denied/);
  error(() => psql('set role authenticated; select * from app_private.experience_choices;'), /permission denied/);
  const first = ops(slot(draft, 12), 'ops_publish');
  assert.ok(query(0, 'catalog').some(({ id }) => id === first.id));
  assert.deepEqual(query(0, 'detail', first.id).people, []);
  assert.equal(join(1, first).membership.state, 'CONFIRMED');
  assert.equal(join(1, first).membership.state, 'CONFIRMED');
  assert.equal(join(2, first).membership.state, 'CONFIRMED');
  if (mode !== 'benchmark') {
    const plan = { multipleGroups: true, methods: ['ALL', 'MIXED'], together: '시작 안내와 마무리는 기존 그룹과 함께해요.' };
    const settings = { id: first.id, ...plan };
    error(() => exchange(1, 'save', settings), /권한/);
    error(() => exchange(0, 'save', settings), /권한/);
    error(() => exchange(30, 'save', { ...settings, methods: ['UNKNOWN'] }), /교류 방식/);
    assert.deepEqual(exchange(30, 'save', settings), plan);
    assert.deepEqual(exchange(0, 'read', { id: first.id }), plan);
    const unpublished = create('교류 계획 비공개 초안', 'coffee', 0, 8);
    assert.deepEqual(exchange(30, 'save', { ...settings, id: unpublished.id }), plan);
    assert.equal(exchange(0, 'read', { id: unpublished.id }), null);
    assert.equal(exchange(2, 'read', { id: unpublished.id }), null);
    assert.equal(query(1, 'detail', first.id).version, first.version);
    assert.equal(query(1, 'detail', first.id).membership.state, 'CONFIRMED');
  }
  const reminders = `select count(*),count(*) filter(where user_id='${account(1)}')
    from public.notifications where title='예정된 활동이 곧 시작돼요' and path='/experiences/${first.id}'`;
  const deliverReminders = 'select app_private.deliver_activity_start_reminders() is null';
  assert.deepEqual(psql(`begin;
    delete from app_private.activity_start_reminders where session='${first.sessions[0].id}';
    delete from public.notifications where title='예정된 활동이 곧 시작돼요' and path='/experiences/${first.id}';
    update public.private_user_data set notifications_enabled=(user_id='${account(1)}')
      where user_id in ('${account(1)}','${account(2)}');
    update app_private.runtime set test_now=${literal(timestamp(-13))};
    ${deliverReminders}; ${reminders};
    update app_private.runtime set test_now=${literal(timestamp(-11))};
    ${deliverReminders}; ${deliverReminders}; ${reminders};
    rollback;`).split('\n').filter((line) => line.includes('|')), ['0|0', '1|1']);
  error(() => psql(transaction(1, deliverReminders)), /permission denied/);
  assert.deepEqual(query(1, 'detail', first.id).people, []);
  preview(1, first.id);
  preview(2, first.id);
  assert.deepEqual(query(0, 'detail', first.id).people, []);
  assert.equal(selectPerson(1, first.id, 2).mutual, false);
  assert.equal(query(2, 'detail', first.id).people[0].mutual, false);
  assert.equal(selectPerson(2, first.id, 1).mutual, true);
  assert.equal(join(3, first).membership.state, 'CONFIRMED');
  error(() => join(4, first), /정원/);
  console.log('PASS A–C 공개 상세, 참가 정원, 독립 등록, 사전 상호 선택');
  const session = first.sessions[0].id;
  ops(first, 'ops_close');
  setClock(timestamp(12.5));
  command(3, 'self_attendance', { id: session });
  error(() => query(3, 'after', session), /진행자/);
  for (const n of [1, 2]) ops(first, 'ops_attend', { user: account(n), session });
  setClock(timestamp(14));
  error(() => query(4, 'after', session), /진행자/);
  error(() => query(3, 'after', session), /진행자/);
  assert.equal(selectPerson(1, session, 2, true).mutual, false);
  assert.equal(query(2, 'after', session).people[0].mutual, false);
  assert.equal(selectPerson(2, session, 1, true).mutual, true);
  assert.ok(psql(`select app_private.v7_met('${account(1)}','${account(2)}');`) === 't');
  assert.ok(JSON.parse(psql(`select app_private.v7_friend_list('${account(1)}');`)).some(({ id }) => id === account(2)));
  const preference = { id: session, activity: 'coffee', budget: 20000, from: timestamp(36), to: timestamp(120), style: 'CONTINUE' };
  command(1, 'preference', { ...preference, peer: account(2), mode: 'REQUIRED' });
  command(2, 'preference', { ...preference, peer: account(1), mode: 'PREFERRED' });
  command(1, 'feedback', { id: session, activityScore: 5, groupScore: 4, wouldReturnAlone: true });
  assert.equal(query(30, 'ops_detail', first.id).metrics.attended, 2);
  console.log('PASS D–E 실제 참석, 자기 요청 구분, 후속 선호와 V7 관계');
  const second = ops(slot(slot(create('검사 커피 후속 반', 'coffee', 15000, 34, first.id), 48), 96), 'ops_publish');
  assert.equal(query(0, 'detail', second.id), null);
  assert.equal(query(3, 'detail', second.id), null);
  assert.equal(query(30, 'ops_detail', second.id).demand.length, 2);
  error(() => ops(second, 'ops_offer', { users: [account(1)] }), /필수 공동 참여/);
  ops(second, 'ops_offer', { users: [account(1), account(2)] });
  assert.equal(join(1, second, 'accept').membership.state, 'PAYMENT_PENDING');
  error(() => ops(second, 'ops_payment', { user: account(1), amount: 1000 }), /참가비/);
  ops(second, 'ops_payment', { user: account(1), amount: 15000 });
  assert.equal(query(1, 'detail', second.id).membership.state, 'PAYMENT_PENDING');
  assert.equal(join(2, second, 'accept').membership.state, 'PAYMENT_PENDING');
  ops(second, 'ops_payment', { user: account(2), amount: 15000 });
  ops(second, 'ops_payment', { user: account(2), amount: 15000 });
  assert.equal(query(1, 'detail', second.id).membership.state, 'CONFIRMED');
  assert.equal(query(30, 'ops_detail', first.id).metrics.paidFollowup, 2);
  assert.equal(query(30, 'ops_detail', second.id).metrics.net, 30000);
  command(2, 'cancel', { id: second.id });
  assert.equal(query(1, 'detail', second.id).membership.payment, 'REFUND_PENDING');
  ops(second, 'ops_refund', { user: account(1) });
  ops(second, 'ops_refund', { user: account(2) });
  assert.equal(query(30, 'ops_detail', second.id).metrics.net, 0);
  assert.equal(join(1, second, 'independent').membership.state, 'PAYMENT_PENDING');
  ops(second, 'ops_payment', { user: account(1), amount: 15000 });
  assert.equal(query(1, 'detail', second.id).membership.state, 'CONFIRMED');
  assert.equal(query(30, 'ops_detail', second.id).metrics.independentRetries, 1);
  assert.equal(query(30, 'ops_detail', first.id).metrics.wouldReturnAlone, 1);
  command(2, 'skip_preference', { id: session });
  assert.equal(query(2, 'after', session).preference, null);
  assert.equal(query(1, 'after', session).people[0].mutual, false);
  assert.ok(!query(0, 'catalog').some(({ id }) => id === second.id));
  console.log('PASS F–I 공동 편성, 개인 동의, 운영자 결제·환불, 독립 참가, 선호 철회');

  const other = ops(slot(create('검사 일정 충돌', 'coffee', 0, 34, undefined, 3), 48), 'ops_publish');
  error(() => join(1, other), /같은 시간에 확정된 약속/);
  const overlap = `app_private.v7_booking_overlaps('${account(1)}',${literal(timestamp(48))},${literal(timestamp(49))})`;
  assert.equal(psql(`select ${overlap};`), 't');
  const race = ops(slot(create('검사 마지막 자리', 'coffee', 0, 34, undefined, 1, 'A'), 60), 'ops_publish');
  const raceSQL = `select ${request('command', 'apply', { id: race.id, version: race.version })}`;
  const run = promisify(execFile);
  const attempts = await Promise.allSettled([3, 4].map((user) => run('psql', ['-X', '-qAt', '-v', 'ON_ERROR_STOP=1',
    '-c', transaction(user, raceSQL)], { env })));
  assert.equal(attempts.filter(({ status }) => status === 'fulfilled').length, 1);
  assert.match(attempts.find(({ status }) => status === 'rejected').reason.stderr, /정원이/);
  assert.equal(query(30, 'ops_detail', race.id).roster.length, 1);
  const changed = ops(race, 'ops_session', { session: race.sessions[0].id,
    startsAt: timestamp(61), endsAt: timestamp(62), agenda: '변경된 일정' });
  error(() => join(1, race), /변경된 조건/);
  const attendee = attempts[0].status === 'fulfilled' ? 3 : 4;
  assert.equal(join(attendee, changed).membership.state, 'CONFIRMED');
  preview(attendee, changed.id);
  assert.deepEqual(query(1, 'detail', changed.id).people, []);

  const held = ops(slot(create('검사 결제 만료', 'coffee', 10000, 18), 20), 'ops_publish');
  assert.equal(join(4, held).membership.state, 'PAYMENT_PENDING');
  setClock(timestamp(19));
  assert.equal(query(4, 'detail', held.id).membership.state, 'EXPIRED');
  error(() => ops(held, 'ops_payment', { user: account(4), amount: 10000 }), /결제 확인 기한/);
  ops(held, 'ops_expire');
  assert.equal(query(4, 'detail', held.id).membership.state, 'CANCELLED');
  psql(`insert into public.user_blocks (blocker,blocked) values('${account(1)}','${account(2)}') on conflict do nothing;`);
  try {
    assert.deepEqual(query(1, 'after', session).people, []);
    assert.equal(psql(`select app_private.v7_met('${account(1)}','${account(2)}');`), 'f');
  } finally {
    psql(`delete from public.user_blocks where blocker='${account(1)}' and blocked='${account(2)}';`);
  }
  const fixtureUsers = [1, 2, 30].map((user) => literal(account(user))).join(',');
  assert.deepEqual(psql(`${guard} begin;
    update public.identity_verifications set provider='integration-test' where user_id in (${fixtureUsers});
    update public.face_verifications set provider='integration-test' where user_id in (${fixtureUsers});
    update app_private.runtime set mock=false;
    select ${overlap}, app_private.experience_shared('${session}','${account(1)}','${account(2)}');
    set local role anon;
    select ${request('query', 'catalog', {})}='[]'::jsonb;
    set local role authenticated;
    set local request.jwt.claim.sub=${literal(account(1))};
    select ${request('query', 'detail', { id: first.id })} is null, ${request('query', 'mine', {})}='[]'::jsonb;
    set local request.jwt.claim.sub=${literal(account(30))};
    set local request.jwt.claims=${literal(JSON.stringify({ sub: account(30), aal: 'aal2' }))};
    select ${request('query', 'ops_detail', { id: first.id })} is null, ${request('query', 'ops_list', {})}='[]'::jsonb;
    rollback;`).split('\n'), ['f|f', 't', 't|t', 't|t']);
  console.log('PASS J–K 마지막 자리 동시 신청, 조건 변경, 실험군 A, 차단, 결제 만료, 집계, 모의 데이터 격리');

  if (mode === 'benchmark') {
    for (let index = 0; index < 30; index++) {
      query(0, 'catalog');
      query(0, 'detail', first.id);
      query(1, 'detail', first.id);
      query(1, 'after', session);
      query(30, 'ops_detail', second.id);
      const conflict = JSON.parse(psql(measure(overlap)));
      assert.equal(conflict.payload, true);
      record('booking:overlap', conflict.ms);
    }
    console.log('프로필|프로그램|일정', psql(`select (select count(*) from public.profiles),
      (select count(*) from app_private.experience_programs),(select count(*) from app_private.experience_sessions);`));
    for (const [label, values] of timings) {
      values.sort((a, b) => a - b);
      console.log([label, values.length, ...[0.5, 0.95].map((p) => values[Math.ceil(p * values.length) - 1].toFixed(2))].join('|'));
    }
  }
} catch (failure) {
  if (failure.stderr) console.error(failure.stderr);
  throw failure;
} finally {
  setClock(null);
}
