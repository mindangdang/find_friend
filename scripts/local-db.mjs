import { execFileSync } from 'node:child_process';
import { lstatSync, realpathSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const projectRoot = realpathSync(fileURLToPath(new URL('..', import.meta.url)));
const infrastructure = join(projectRoot, 'infrastructure');

function supabaseCommand(args, { workdir, id }) {
  return execFileSync('npm', [
    'exec', '--yes', '--package=supabase@3.5.0', '--',
    'supabase', ...args, ...(id ? ['--stack', id] : []), '--workdir', workdir, '--output-format', 'json',
  ], {
    cwd: projectRoot, env: { ...process.env, SUPABASE_EXPERIMENTAL_STACK: '1' },
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function legacyStack(registered) {
  const candidates = registered.filter((stack) => stack.project_root === projectRoot && stack.name === 'default');
  const main = candidates.find((stack) => stack.branch_context === 'refs/heads/main');
  if (!main && candidates.length > 1) throw new Error('기존 로컬 DB가 여러 개입니다. DONGNE_DB_STACK에 사용할 ID를 지정해 주세요.');
  return main ?? candidates[0];
}

export function databaseTarget(workdir) {
  if (workdir) return { workdir };
  const list = JSON.parse(supabaseCommand(['stack', 'list'], { workdir: infrastructure }));
  const stacks = Array.isArray(list) ? list : list.stacks;
  const chosen = process.env.DONGNE_DB_STACK;
  const existing = chosen ? stacks.find((stack) => stack.id === chosen &&
    [infrastructure, projectRoot].includes(stack.project_root)) : legacyStack(stacks);
  if (chosen && !existing) throw new Error('DONGNE_DB_STACK이 이 저장소의 로컬 DB를 가리켜야 합니다.');
  return { workdir: infrastructure, id: existing?.id, legacy: existing?.project_root === projectRoot };
}

function linkLegacyConfig() {
  // The managed CLI retains the original root for an existing stack, even when addressed by ID.
  const link = join(projectRoot, 'supabase');
  if (!lstatSync(link, { throwIfNoEntry: false })) symlinkSync('infrastructure/supabase', link, 'dir');
  if (realpathSync(link) !== join(infrastructure, 'supabase')) {
    throw new Error('기존 루트 supabase/를 확인해 주세요. 기존 DB를 위해 올바른 설정 경로가 필요합니다.');
  }
}

export function runDatabase(command, target = databaseTarget()) {
  const args = ['stack', command];
  if (command === 'start' || command === 'install') args.push('--runtime', 'native', '--frozen');
  if (command === 'start' && target.legacy) linkLegacyConfig();
  try {
    const output = supabaseCommand(args, command === 'install' ? { workdir: target.workdir } : target);
    return command === 'status' ? JSON.parse(output) : undefined;
  } catch {
    throw new Error(`로컬 Supabase ${command} 단계에 실패했습니다. 포트, 스택 상태와 잠금 파일을 확인해 주세요.`);
  }
}

export function applyLocalMigrations(target) {
  try {
    const { applied } = JSON.parse(supabaseCommand(['migration', 'up'], target));
    return applied.length;
  } catch {
    throw new Error('로컬 Supabase 마이그레이션에 실패했습니다. SQL 파일과 로컬 적용 이력을 확인해 주세요.');
  }
}

export function resetLocalDatabase(target) {
  return supabaseCommand(['db', 'reset', '--local'], target);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const command = process.argv[2];
  try {
    if (!['install', 'start', 'stop', 'status'].includes(command)) throw new Error('install, start, stop, status 중 하나를 지정해 주세요.');
    const result = runDatabase(command);
    if (result) {
      console.log(`로컬 Supabase: ${result.lifecycle} (${result.identity.id.slice(0, 8)})`);
    } else console.log(`로컬 Supabase ${command} 완료`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
