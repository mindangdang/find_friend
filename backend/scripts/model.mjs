import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';

const backend = fileURLToPath(new URL('..', import.meta.url));
const runtime = resolve(backend, '.local');
const stateFile = resolve(runtime, 'llama-server.json');
const lockFile = resolve(runtime, 'llama-server.lock');
const log = resolve(runtime, 'llama-server.log');
const secretFile = resolve(runtime, 'llama-server.key');
export const modelAlias = 'gemma-4-12b-it-qat';

function integer(name, fallback, minimum, maximum) {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isInteger(value) || value < minimum || value > maximum) throw new Error(`${name} 범위를 확인해 주세요.`);
  return value;
}

export function modelUrl() {
  const base = new URL(process.env.LLM_BASE_URL ?? 'http://127.0.0.1:8080/v1');
  if (base.protocol !== 'http:' || base.hostname !== '127.0.0.1' || !base.port ||
    base.username || base.password || base.pathname !== '/v1' || base.search || base.hash) {
    throw new Error('LLM_BASE_URL에 http://127.0.0.1:<포트>/v1 형식의 주소를 설정해 주세요.');
  }
  return base;
}

export function loadBackendEnvironment() {
  const file = resolve(backend, '.env');
  if (existsSync(file)) process.loadEnvFile(file);
}

export function modelApiKey({ managed = false } = {}) {
  if (!managed && process.env.LLM_API_KEY) return process.env.LLM_API_KEY;
  mkdirSync(runtime, { recursive: true, mode: 0o700 });
  try { writeFileSync(secretFile, randomBytes(32).toString('hex') + '\n', { flag: 'wx', mode: 0o600 }); }
  catch (error) { if (error.code !== 'EEXIST') throw error; }
  return readFileSync(secretFile, 'utf8').trim();
}

export function requireAvailablePort(port, host = '127.0.0.1') {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.once('error', (error) => reject(error.code === 'EADDRINUSE' ?
      new Error(`${host}:${port} 포트가 이미 사용 중입니다.`) : error));
    server.listen({ host, port: Number(port), exclusive: true }, () => server.close(resolvePort));
  });
}

function processStart(pid) {
  if (!Number.isSafeInteger(pid) || pid < 2) return;
  try {
    return execFileSync('ps', ['-p', String(pid), '-o', 'lstart=', '-o', 'stat='], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
      .trim().replace(/\s+\S+$/, (status) => status.trim().startsWith('Z') ? ' zombie' : '');
  } catch {
    return undefined;
  }
}

function fileState(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return undefined;
  }
}

function sameProcess(state) {
  return Boolean(state?.started && !state.started.endsWith(' zombie') && processStart(state.pid) === state.started);
}

async function locked(action) {
  mkdirSync(runtime, { recursive: true, mode: 0o700 });
  let lock;
  try {
    lock = openSync(lockFile, 'wx', 0o600);
  } catch (error) {
    if (error.code === 'EEXIST') throw new Error('모델 시작 또는 종료 작업이 진행 중입니다. 작업이 끝난 뒤 다시 실행해 주세요.');
    throw error;
  }
  try {
    return await action();
  } finally {
    closeSync(lock);
    unlinkSync(lockFile);
  }
}

async function healthy(origin) {
  try {
    const response = await fetch(`${origin}/health`, { signal: AbortSignal.timeout(1250), redirect: 'error' });
    return response.ok && (await response.json()).status === 'ok';
  } catch {
    return false;
  }
}

export async function modelStatus() {
  const base = modelUrl();
  const state = fileState(stateFile);
  if (!sameProcess(state)) return { health: 'stopped', origin: base.origin };
  return { ...state, health: await healthy(state.origin) ? 'ready' : 'loading' };
}

function checkModel(path, runtimeBinary) {
  if (!statSync(path, { throwIfNoEntry: false })?.isFile()) throw new Error(`Gemma GGUF 파일을 찾을 수 없습니다. LLM_MODEL_PATH를 확인해 주세요. (${path})`);
  try {
    execFileSync(runtimeBinary, ['--version'], { stdio: 'ignore', timeout: 10_000 });
  } catch {
    throw new Error('llama-server를 실행할 수 없습니다. llama.cpp 설치 또는 LLAMA_SERVER_BIN을 확인해 주세요.');
  }
}

async function waitUntilReady(state, timeout, signal) {
  const deadline = Date.now() + timeout;
  while (sameProcess(state) && Date.now() < deadline) {
    signal?.throwIfAborted();
    if (await healthy(state.origin)) return;
    await sleep(250, undefined, { signal });
  }
  const output = readFileSync(log, 'utf8');
  if (/out of memory|failed to allocate|cannot allocate|allocation failed/i.test(output)) {
    throw new Error(`모델을 위한 메모리가 부족합니다. LLM_CONTEXT_SIZE 또는 LLM_GPU_LAYERS를 줄여 주세요. (${log})`);
  }
  if (/address already in use|couldn.t bind|failed to bind|failed to listen/i.test(output)) {
    throw new Error(`모델 포트가 사용 중입니다. LLM_BASE_URL의 포트를 바꿔 주세요. (${log})`);
  }
  throw new Error(`Gemma 모델이 준비되지 않았습니다. 시작 로그를 확인해 주세요. (${log})`);
}

export async function startModel({ signal } = {}) {
  return locked(async () => {
    const existing = fileState(stateFile);
    const base = modelUrl();
    const timeout = integer('LLM_STARTUP_TIMEOUT_SECONDS', 120, 2, 600) * 1000;
    if (sameProcess(existing)) {
      if (existing.origin !== base.origin) throw new Error('이미 실행 중인 모델을 종료한 뒤 포트를 변경해 주세요.');
      await waitUntilReady(existing, timeout, signal);
      return { ...existing, owned: false };
    }
    const model = resolve(backend, process.env.LLM_MODEL_PATH ?? 'models/gemma/gemma-4-12B-it-qat-UD-Q4_K_XL.gguf');
    const binary = process.env.LLAMA_SERVER_BIN ?? 'llama-server';
    const layers = process.env.LLM_GPU_LAYERS ?? 'auto';
    const context = integer('LLM_CONTEXT_SIZE', 8192, 1024, 262144);
    const parallel = integer('LLM_PARALLEL', 1, 1, 16);
    if (!/^(auto|all|\d+)$/.test(layers)) throw new Error('LLM_GPU_LAYERS는 auto, all 또는 0 이상이어야 합니다.');
    checkModel(model, binary);
    await requireAvailablePort(base.port);
    signal?.throwIfAborted();
    // Keep the same project-local key across restarts so the running gateway can recover.
    modelApiKey({ managed: true });
    const output = openSync(log, 'w', 0o600);
    let child;
    try {
      child = spawn(binary, ['--model', model, '--alias', modelAlias, '--host', '127.0.0.1', '--port', base.port,
        '--ctx-size', String(context), '--parallel', String(parallel), '--gpu-layers', layers,
        '--jinja', '--reasoning', 'off', '--no-context-shift', '--cache-ram', '0', '--no-ui', '--no-slots',
        '--api-key-file', secretFile, '--cors-origins', 'localhost', '--no-cors-credentials', '--no-agent', '--offline'],
      { detached: true, stdio: ['ignore', output, output] });
      await new Promise((resolveSpawn, reject) => child.once('spawn', resolveSpawn).once('error', reject));
    } finally {
      closeSync(output);
    }
    const state = { pid: child.pid, started: processStart(child.pid), origin: base.origin };
    try {
      writeFileSync(stateFile, JSON.stringify(state), { mode: 0o600 });
      child.unref();
      console.log(`Gemma 모델을 불러오는 중입니다. (${log})`);
      await waitUntilReady(state, timeout, signal);
      return { ...state, owned: true };
    } catch (error) {
      await terminate(state);
      throw error;
    }
  });
}

async function terminate(state) {
  if (!sameProcess(state)) return;
  process.kill(state.pid, 'SIGTERM');
  const deadline = Date.now() + 15_000;
  while (sameProcess(state) && Date.now() < deadline) await sleep(200);
  if (sameProcess(state)) throw new Error('정상 종료를 기다리고 있습니다. 잠시 후 상태를 다시 확인해 주세요.');
}

export async function stopModel(owned) {
  return locked(async () => {
    const state = fileState(stateFile);
    if (!state || (owned && (state.pid !== owned.pid || state.started !== owned.started))) return false;
    const active = sameProcess(state);
    if (active) await terminate(state);
    unlinkSync(stateFile);
    return active;
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const startup = new AbortController();
  const interrupt = () => startup.abort(new Error('Gemma 시작을 중지했습니다.'));
  process.on('SIGINT', interrupt);
  process.on('SIGTERM', interrupt);
  try {
    loadBackendEnvironment();
    const action = process.argv[2];
    if (action === 'start') {
      const { origin, owned } = await startModel({ signal: startup.signal });
      console.log(`Gemma ${owned ? '준비 완료' : '실행 중'} (${origin})`);
    } else if (action === 'stop') {
      console.log(await stopModel() ? 'Gemma 모델 서버를 종료했습니다.' : '관리 중인 Gemma 모델 서버가 없습니다.');
    } else if (action === 'status') {
      const { health, origin } = await modelStatus();
      console.log(`Gemma ${ { ready: '준비 완료', loading: '로딩 중', stopped: '중지됨' }[health] } (${origin})`);
    } else throw new Error('start, stop, status 중 하나를 지정해 주세요.');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', interrupt);
  }
}
