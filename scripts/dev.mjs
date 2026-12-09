import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { loadBackendEnvironment, modelApiKey, requireAvailablePort, startModel, stopModel } from '../backend/scripts/model.mjs';
import { applyLocalMigrations, databaseTarget, projectRoot, runDatabase } from './local-db.mjs';
import { stackConnection } from './local-env.mjs';

const mode = process.argv[2];
const args = process.argv.slice(3);
const webPortOption = args.find((argument) => argument.startsWith('--port='))?.slice('--port='.length)
  ?? (args.includes('--port') ? (args[args.indexOf('--port') + 1] ?? '') : undefined);
const expoEnvironment = { ...process.env };
const controller = new AbortController();
const children = [];
const interrupt = () => controller.abort();
process.on('SIGINT', interrupt);
process.on('SIGTERM', interrupt);
if (process.channel && process.env.EXPO_PUBLIC_DONGNE_INTERACTIVE_DEMO === '1') {
  process.on('disconnect', interrupt);
  process.channel.unref();
}

function devPort(variable, fallback, option) {
  const port = Number(option ?? process.env[variable] ?? fallback);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error(`${variable} 포트를 확인해 주세요.`);
  return port;
}

function start(bin, params, env, name) {
  const child = spawn(bin, params, { cwd: projectRoot, detached: true, env, stdio: ['ignore', 'inherit', 'inherit'] });
  const exited = new Promise((resolve) => {
    child.on('exit', (code, signal) => resolve({ name, code, signal }));
    child.on('error', (error) => resolve({ name, error }));
  });
  children.push({ child, exited });
}

async function probe(url, matches) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(1500), redirect: 'error' });
    return response.ok && await matches(response);
  } catch {
    return false;
  }
}

async function ready(url, matches, name) {
  for (let attempt = 0; attempt < 150 && !controller.signal.aborted; attempt++) {
    if (await probe(url, matches)) return;
    if (children.some(({ child }) => child.exitCode !== null || child.signalCode !== null || !child.pid)) break;
    await sleep(500);
  }
  if (!controller.signal.aborted) throw new Error(`${name} 서버가 시작되지 않았습니다.`);
}

function startBackend(port, supabase, webPort, managed) {
  const allowed = `http://localhost:${webPort},http://127.0.0.1:${webPort}`;
  start('uv', ['run', '--locked', '--project', 'backend', 'uvicorn', 'app.main:app', '--app-dir', 'backend',
    '--host', '127.0.0.1', '--port', String(port), '--no-access-log'], {
    ...process.env,
    AI_ENABLED: '1',
    AI_ALLOWED_ORIGINS: process.env.AI_ALLOWED_ORIGINS ?? allowed,
    SUPABASE_URL: supabase.API_URL,
    SUPABASE_PUBLISHABLE_KEY: supabase.PUBLISHABLE_KEY,
    LLM_API_KEY: modelApiKey({ managed }),
  }, 'FastAPI');
}

function startWeb(port, backendPort, supabase) {
  const portArgs = webPortOption === undefined ? ['--port', String(port)] : [];
  start('npm', ['run', 'web', '--workspace', '@dongne-friend/frontend', '--', '--host', 'localhost', ...portArgs, ...args], {
    ...expoEnvironment,
    // Metro's development env merges dotenv over shell values. Keep explicit stack selection separate.
    EXPO_PUBLIC_DONGNE_DEV_SUPABASE_URL: supabase?.API_URL ?? expoEnvironment.EXPO_PUBLIC_SUPABASE_URL,
    EXPO_PUBLIC_DONGNE_DEV_SUPABASE_KEY: supabase?.PUBLISHABLE_KEY ?? expoEnvironment.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    EXPO_PUBLIC_DONGNE_DEV_APP_MODE: supabase ? 'mock' : expoEnvironment.EXPO_PUBLIC_APP_MODE,
    EXPO_PUBLIC_DONGNE_DEV_AI_URL: mode === 'demo-web' ? '' : supabase || process.env.BACKEND_PORT || expoEnvironment.EXPO_PUBLIC_AI_API_URL
      ? (expoEnvironment.EXPO_PUBLIC_AI_API_URL ?? `http://127.0.0.1:${backendPort}`)
      : undefined,
  }, 'Expo');
}

async function waitForExit() {
  const stopped = controller.signal.aborted ? Promise.resolve() : new Promise((resolve) => {
    controller.signal.addEventListener('abort', () => resolve(), { once: true });
  });
  const result = await Promise.race([stopped, ...children.map(({ exited }) => exited)]);
  if (result && !controller.signal.aborted && result.code !== 0) {
    throw new Error(`${result.name} 종료 (${result.error?.code ?? result.signal ?? result.code})`);
  }
}

async function stopChildren() {
  for (const { child } of children) {
    if (!child.pid || child.exitCode !== null || child.signalCode !== null) continue;
    try { process.kill(-child.pid, 'SIGTERM'); }
    catch (error) { if (error.code !== 'ESRCH') throw error; }
  }
  const timer = setTimeout(() => {
    for (const { child } of children) {
      if (!child.pid || child.exitCode !== null || child.signalCode !== null) continue;
      try { process.kill(-child.pid, 'SIGKILL'); }
      catch (error) { if (error.code !== 'ESRCH') console.error(error.message); }
    }
  }, 5000);
  try { await Promise.all(children.map(({ exited }) => exited)); }
  finally { clearTimeout(timer); }
}

let model;
let ownedDatabase;
try {
  if (mode !== 'demo-web') loadBackendEnvironment();
  if (process.env.BACKEND_HOST && process.env.BACKEND_HOST !== '127.0.0.1') {
    throw new Error('BACKEND_HOST는 127.0.0.1을 사용해 주세요.');
  }
  const backendPort = devPort('BACKEND_PORT', 8000);
  const webPort = devPort('DONGNE_WEB_PORT', 8081, webPortOption);
  const webUrl = `http://127.0.0.1:${webPort}`;
  const backendUrl = `http://127.0.0.1:${backendPort}`;
  const matchesWeb = (response) => response.headers.get('x-react-native-project-root') === join(projectRoot, 'frontend');
  const matchesBackend = async (response) => {
    const body = await response.json();
    return body.status === 'ok' && ['ready', 'unavailable'].includes(body.model);
  };

  if (mode === 'web') {
    await requireAvailablePort(webPort);
    startWeb(webPort, backendPort);
  } else if (mode === 'demo-web') {
    const { env } = stackConnection({ workdir: process.env.DONGNE_DEV_STACK_DIR,
      apiPort: process.env.DONGNE_DEV_API_PORT, dbPort: process.env.DONGNE_DEV_DB_PORT });
    await requireAvailablePort(webPort);
    startWeb(webPort, backendPort, env);
    await ready(`${webUrl}/status`, matchesWeb, 'Expo');
    if (!controller.signal.aborted) console.log(`체험 앱 준비 완료 (${webUrl})`);
  } else if (mode === 'backend' || mode === 'dev') {
    const target = databaseTarget(process.env.DONGNE_DEV_STACK_DIR);
    const stack = () => stackConnection({
      target, apiPort: process.env.DONGNE_DEV_API_PORT, dbPort: process.env.DONGNE_DEV_DB_PORT,
    });
    let database;
    try { database = stack(); }
    catch (error) {
      if (mode !== 'dev') throw error;
      runDatabase('start', target);
      ownedDatabase = target;
      database = stack();
      ownedDatabase = database.target;
    }
    if (mode === 'dev') {
      const applied = applyLocalMigrations(database.target);
      console.log(applied ? `로컬 Supabase 마이그레이션 ${applied}개를 적용했습니다.` : '로컬 Supabase 마이그레이션이 최신 상태입니다.');
      model = await startModel({ signal: controller.signal });
    }
    const supabase = database.env;
    if (!controller.signal.aborted && !(await probe(`${backendUrl}/health`, matchesBackend))) {
      await requireAvailablePort(backendPort);
      startBackend(backendPort, supabase, webPort, mode === 'dev');
      await ready(`${backendUrl}/health`, matchesBackend, 'FastAPI');
    }
    if (!controller.signal.aborted && mode === 'dev' && !(await probe(`${webUrl}/status`, matchesWeb))) {
      await requireAvailablePort(webPort);
      startWeb(webPort, backendPort, supabase);
      await ready(`${webUrl}/status`, matchesWeb, 'Expo');
    }
    if (!controller.signal.aborted) console.log(`로컬 개발 서버 준비 완료 (${mode === 'dev' ? webUrl : backendUrl})`);
  } else throw new Error('dev, backend 또는 web을 실행해 주세요.');
  if (children.length) await waitForExit();
} catch (error) {
  if (!controller.signal.aborted) {
    console.error(error.message);
    process.exitCode = 1;
  }
} finally {
  await stopChildren();
  try { if (model?.owned) await stopModel(model); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
  try { if (ownedDatabase) runDatabase('stop', ownedDatabase); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
  if (process.connected) process.disconnect();
}
