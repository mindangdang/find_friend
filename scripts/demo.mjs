import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { cpSync, existsSync, mkdirSync, readFileSync, realpathSync, rmdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { requireAvailablePort } from '../backend/scripts/model.mjs';
import { applyLocalMigrations, projectRoot, resetLocalDatabase, runDatabase } from './local-db.mjs';
import { stackConnection } from './local-env.mjs';

const fingerprint = createHash('sha256').update(projectRoot).digest('hex').slice(0, 12);
const root = join(realpathSync(homedir()), '.find-friend-demo-' + fingerprint);
const workdir = join(root, 'infrastructure');
const project = 'dongne-friend-demo-' + fingerprint;
const [apiPort, dbPort, inboxPort, webPort, backendPort] = ['61841', '61842', '61843', '8185', '8186'];
const [command, option] = process.argv.slice(2);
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
function seed(stack) {
  if (marker(stack)) {
    if (checksum(stack) !== stack.identity.id) throw new Error('데모 데이터의 스택 식별자가 일치하지 않습니다.');
    return;
  }
  const fixture = readFileSync(new URL('../infrastructure/supabase/demo.sql', import.meta.url), 'utf8');
  query(stack, "begin; set local dongne.demo_stack_id='" + stack.identity.id + "'; " + fixture + ' commit;');
  console.log('가상 사용자와 활동 데이터를 준비했습니다.');
}

async function main() {
  if (!['start', 'status', 'reset'].includes(command) ||
      (command === 'reset' ? option !== '--confirm' : command === 'start' ? option !== undefined && option !== '--ai' : option !== undefined) ||
      process.argv.length > 4) throw new Error('npm run demo [-- --ai], npm run demo:status 또는 npm run demo:reset을 사용해 주세요.');
  if (command === 'status') {
    if (!existsSync(workdir)) return console.log('체험 스택이 아직 없습니다. npm run demo로 시작하세요.');
    let stack;
    try { stack = connection(); }
    catch { return console.log('체험 스택에 연결할 수 없습니다. npm run demo로 시작하세요.'); }
    const web = await fetch('http://localhost:' + webPort + '/status', { signal: AbortSignal.timeout(1000) }).catch(() => null);
    if (!marker(stack) || checksum(stack) !== stack.identity.id) throw new Error('체험 데이터 상태를 확인해 주세요.');
    const stats = query(stack, 'select stats from app_private.interactive_demo where singleton;');
    console.log(`체험 스택 ${stack.identity.id.slice(0, 8)} 준비됨 · 웹 ${web?.ok ? '실행 중' : '중지'} · http://localhost:${webPort}`);
    console.log('초기 시드 ' + stats);
    return;
  }
  await requireAvailablePort(webPort);
  mkdirSync(root, { recursive: true, mode: 0o700 });
  if (realpathSync(root) !== root) throw new Error('체험 스택 폴더 경로를 확인해 주세요.');
  const lock = join(root, 'in-use');
  mkdirSync(lock);
  try {
    prepare();
    let stack;
    try { stack = connection(); }
    catch (error) {
      if (command === 'reset') throw new Error('실행 중인 체험 DB를 확인할 수 없습니다. 먼저 npm run demo로 체험 DB를 준비하세요.');
      await Promise.all([apiPort, dbPort, inboxPort].map((port) => requireAvailablePort(Number(port))));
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
    console.log('체험 앱 http://localhost:' + webPort);
    const web = spawn(process.execPath, ['scripts/dev.mjs', option === '--ai' ? 'dev' : 'demo-web'], { cwd: projectRoot, env, stdio: 'inherit' });
    const stop = () => web.kill('SIGTERM');
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    try {
      const [code] = await once(web, 'exit');
      if (code) process.exitCode = code;
    } finally {
      process.off('SIGINT', stop);
      process.off('SIGTERM', stop);
    }
  } finally {
    rmdirSync(lock);
  }
}

main().catch((error) => {
  console.error(error.code === 'EEXIST' ? '체험 명령이 이미 실행 중입니다.' : error.message);
  process.exitCode = 1;
});
