import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { cpSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { requireAvailablePort } from '../backend/scripts/model.mjs';
import { applyLocalMigrations, projectRoot, resetLocalDatabase, runDatabase } from './local-db.mjs';
import { stackConnection } from './local-env.mjs';
import { acquireDemoLock } from './demo-lock.mjs';

const fingerprint = createHash('sha256').update(projectRoot).digest('hex').slice(0, 12);
const root = join(realpathSync(homedir()), '.find-friend-demo-' + fingerprint);
const workdir = join(root, 'infrastructure');
const project = 'dongne-friend-demo-' + fingerprint;
const [apiPort, dbPort, inboxPort, webPort, backendPort] = ['61841', '61842', '61843', '8185', '8186'];
const [command, option] = process.argv.slice(2);
const demoCohorts = {
  taekwondo: '62000000-0000-4000-8000-000000000001',
  regular: '62000000-0000-4000-8000-000000000002',
  walk: '62000000-0000-4000-8000-000000000003',
};
const timeChoices = [...Object.keys(demoCohorts).flatMap((activity) => [activity + '-start', activity + '-end']),
  'friend-start', 'friend-end', 'pods-ready', 'now'];
delete process.env.SUPABASE_STACK;

function prepare() {
  mkdirSync(workdir, { recursive: true, mode: 0o700 });
  if (realpathSync(workdir) !== workdir) throw new Error('체험 스택 폴더 경로를 확인해 주세요.');
  const identityPath = join(root, 'owner');
  if (!existsSync(identityPath)) writeFileSync(identityPath, projectRoot, { flag: 'wx', mode: 0o600 });
  if (realpathSync(identityPath) !== identityPath || readFileSync(identityPath, 'utf8') !== projectRoot) {
    throw new Error('현재 저장소의 체험 스택인지 확인해 주세요.');
  }
  const source = join(projectRoot, 'infrastructure/supabase');
  const destination = join(workdir, 'supabase');
  mkdirSync(destination, { recursive: true });
  if (realpathSync(destination) !== destination) throw new Error('체험 데이터베이스 설정 경로를 확인해 주세요.');
  for (const name of ['migrations', 'functions', 'seed.sql', 'supabase.lock']) {
    cpSync(join(source, name), join(destination, name), {
      recursive: true, filter: (path) => !path.split('/').some((part) => part.startsWith('.env')),
    });
  }
  const config = readFileSync(join(source, 'config.toml'), 'utf8')
    .replace(/^project_id = "dongne-friend"$/m, 'project_id = "' + project + '"')
    .replace(/^(port\s*=\s*)5432([123])$/gm, (_, assignment, index) => assignment + [apiPort, dbPort, inboxPort][Number(index) - 1]);
  if (!config.includes(project) || ![apiPort, dbPort, inboxPort].every((port) => config.includes('port = ' + port))) {
    throw new Error('체험 스택 설정의 이름과 포트를 확인해 주세요.');
  }
  writeFileSync(join(destination, 'config.toml'), config);
}

function connection() {
  const stack = stackConnection({ workdir, apiPort, dbPort });
  if (stack.identity.project_root !== workdir || stack.identity.name !== 'default' ||
      !/^[0-9a-f]{64}$/.test(stack.identity.id)) throw new Error('체험 스택의 식별자가 일치하지 않습니다.');
  return stack;
}

function query(stack, input) {
  const url = new URL(stack.env.DB_URL);
  const result = execFileSync('psql', ['-X', '-qAt', '-v', 'ON_ERROR_STOP=1'], {
    input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'],
    env: { PATH: process.env.PATH, PGHOST: url.hostname, PGPORT: dbPort,
      PGUSER: decodeURIComponent(url.username), PGPASSWORD: decodeURIComponent(url.password), PGDATABASE: url.pathname.slice(1) },
  });
  return result.trim();
}

const marker = (stack) => query(stack, "select coalesce(to_regclass('app_private.interactive_demo')::text, '');");
const checksum = (stack) => query(stack, 'select stack_id from app_private.interactive_demo where singleton;');

function setDemoTime(stack, choice) {
  const [activity, phase] = choice.split('-');
  const point = phase === 'start' ? 'starts_at' : 'ends_at';
  const timestamp = choice === 'now' ? 'null' : choice === 'pods-ready' ? "statement_timestamp()+interval '21 minutes'"
    : activity === 'friend' ? `(select ${point}+interval '1 minute'
      + case when '${phase}'='end' then make_interval(mins=>c.checkin_after) else interval '0' end
      from app_private.v7_proposals cross join public.app_config c
      where friend_activity is not null and status='CONFIRMED' and starts_at>statement_timestamp()
      order by starts_at limit 1)` : `(select ${point}+interval '1 minute'
    from app_private.experience_sessions where cohort='${demoCohorts[activity]}' and starts_at>statement_timestamp()
    order by starts_at limit 1)`;
  const changed = query(stack, `begin;
    set local dongne.demo_stack_id='${stack.identity.id}';
    select app_private.lock_state();
    with target as (select (${timestamp})::timestamptz as instant)
    update app_private.runtime set test_now=target.instant from target
    where runtime.singleton and app_private.mock()
      and exists(select 1 from app_private.interactive_demo where singleton and stack_id=current_setting('dongne.demo_stack_id'))
      and (${choice === 'now'} or target.instant is not null)
    returning coalesce(to_char(test_now at time zone 'Asia/Seoul','YYYY-MM-DD HH24:MI')||' KST','현재 시각');
    commit;`);
  if (!changed) throw new Error('체험 시간을 바꿀 수 없습니다. 앞으로 열릴 예시 일정과 체험 스택을 확인해 주세요.');
  console.log('체험 DB 시각 ' + changed);
}

function seed(stack) {
  const runFixture = (filename) => {
    const fixture = readFileSync(new URL('../infrastructure/supabase/fixtures/demo/' + filename, import.meta.url), 'utf8');
    query(stack, "begin; set local dongne.demo_stack_id='" + stack.identity.id + "'; " + fixture + ' commit;');
  };
  if (!marker(stack)) {
    runFixture('base.sql');
    console.log('가상 사용자와 활동 데이터를 준비했습니다.');
  }
  if (checksum(stack) !== stack.identity.id) throw new Error('데모 데이터의 스택 식별자가 일치하지 않습니다.');
  runFixture('activity-connections.sql');
  runFixture('community-quality.sql');
  runFixture('friend-groups.sql');
}

async function main() {
  const options = { start: [undefined, '--ai'], status: [undefined], reset: ['--confirm'], time: timeChoices };
  if (!Object.hasOwn(options, command) || !options[command].includes(option) || process.argv.length > 4) {
    throw new Error('npm run demo [-- --ai], npm run demo:status, npm run demo:reset 또는 npm run demo:time -- ' + timeChoices.join('|'));
  }
  if (command === 'status' || command === 'time') {
    let stack;
    try { if (existsSync(workdir)) stack = connection(); }
    catch { /* A stopped local stack cannot be queried. */ }
    if (!stack) {
      const message = '체험 스택에 연결할 수 없습니다. npm run demo로 시작하세요.';
      if (command === 'time') throw new Error(message);
      return console.log(message);
    }
    if (!marker(stack) || checksum(stack) !== stack.identity.id) throw new Error('체험 데이터 상태를 확인해 주세요.');
    if (command === 'time') return setDemoTime(stack, option);
    const [web, ai] = await Promise.all([
      fetch('http://localhost:' + webPort + '/status', { signal: AbortSignal.timeout(1000) }).catch(() => null),
      fetch('http://127.0.0.1:' + backendPort + '/health', { signal: AbortSignal.timeout(1000) })
        .then((response) => response.ok ? response.json() : null).catch(() => null),
    ]);
    const stats = query(stack, 'select stats from app_private.interactive_demo where singleton;');
    const simulatedTime = query(stack, "select to_char(test_now at time zone 'Asia/Seoul','YYYY-MM-DD HH24:MI') from app_private.runtime where singleton;");
    console.log(`체험 스택 ${stack.identity.id.slice(0, 8)} 준비됨 · 웹 ${web?.ok ? '실행 중' : '중지'} · http://localhost:${webPort}`);
    console.log('AI ' + (ai?.model === 'ready' ? '준비 완료' : ai ? '모델 연결 대기' : '중지'));
    console.log('초기 시드 ' + stats);
    if (simulatedTime) console.log(`체험 DB 시각 ${simulatedTime} KST · 현재 시각으로 돌아가려면 npm run demo:time -- now`);
    return;
  }
  mkdirSync(root, { recursive: true, mode: 0o700 });
  if (realpathSync(root) !== root) throw new Error('체험 스택 폴더 경로를 확인해 주세요.');
  const ownerPath = join(root, 'owner');
  if (existsSync(ownerPath) && (realpathSync(ownerPath) !== ownerPath || readFileSync(ownerPath, 'utf8') !== projectRoot)) {
    throw new Error('현재 저장소의 체험 스택인지 확인해 주세요.');
  }
  let web;
  let release;
  let stopping = false;
  const stop = () => {
    stopping = true;
    web?.kill('SIGTERM');
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  try {
    release = await acquireDemoLock({ directory: join(root, 'in-use'), project: projectRoot, port: 61844,
      onRecovery: () => console.log('이전 체험 실행에서 남은 잠금을 정리했어요.') });
    await requireAvailablePort(Number(webPort));
    if (stopping) return;
    prepare();
    let stack;
    try { stack = connection(); }
    catch (error) {
      if (command === 'reset') throw new Error('실행 중인 체험 DB를 확인할 수 없습니다. 먼저 npm run demo로 체험 DB를 준비하세요.');
      await Promise.all([apiPort, dbPort, inboxPort].map((port) => requireAvailablePort(Number(port))));
      if (stopping) return;
      runDatabase('install', { workdir });
      runDatabase('start', { workdir });
      stack = connection();
    }
    if (command === 'reset') {
      if (!marker(stack) || checksum(stack) !== stack.identity.id) throw new Error('초기화 가능한 체험 DB가 아닙니다.');
      resetLocalDatabase(stack.target);
      stack = connection();
    }
    applyLocalMigrations(stack.target);
    try { seed(stack); }
    catch (error) {
      // Report only PostgreSQL's primary diagnostic, with no failing row or query text.
      const details = String(error.stderr ?? '');
      const code = details.match(/ERROR:\s+([^\n]+)/)?.[1];
      const line = details.match(/LINE \d+/)?.[0];
      throw new Error('체험 데이터 준비 실패' + (code ? ' (' + [code, line].filter(Boolean).join(' · ') + ')' : '.'));
    }
    if (command === 'reset') return console.log('체험 DB만 초기화했습니다.');
    const env = { ...process.env, DONGNE_DEV_STACK_DIR: workdir, DONGNE_DEV_API_PORT: apiPort,
      DONGNE_DEV_DB_PORT: dbPort, DONGNE_WEB_PORT: webPort, BACKEND_PORT: backendPort, BACKEND_HOST: '127.0.0.1',
      EXPO_NO_DOTENV: '1', EXPO_PUBLIC_DONGNE_INTERACTIVE_DEMO: '1', EXPO_PUBLIC_DONGNE_DEV_AI_URL: 'http://127.0.0.1:' + backendPort };
    if (option === '--ai') await requireAvailablePort(Number(backendPort));
    if (stopping) return;
    console.log('체험 앱 http://localhost:' + webPort);
    web = spawn(process.execPath, ['scripts/dev.mjs', option === '--ai' ? 'dev' : 'demo-web'], { cwd: projectRoot, env, stdio: ['inherit', 'inherit', 'inherit', 'ipc'] });
    const [code] = await once(web, 'exit');
    if (code) process.exitCode = code;
  } finally {
    try {
      release?.();
    } finally {
      process.off('SIGINT', stop);
      process.off('SIGTERM', stop);
    }
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
