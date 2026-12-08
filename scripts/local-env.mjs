import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { databaseTarget, projectRoot, runDatabase } from './local-db.mjs';

export function stackConnection({ workdir, target = databaseTarget(workdir), apiPort = '54321', dbPort = '54322' } = {}) {
  const { env, identity } = runDatabase('status', target);
  if (!env?.API_URL || !env.DB_URL || !env.PUBLISHABLE_KEY) throw new Error('로컬 Supabase를 먼저 실행해 주세요.');
  const address = new URL(env.API_URL);
  const database = new URL(env.DB_URL);
  const loopback = (url) => ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (!loopback(address) || address.port !== apiPort || !loopback(database) || database.port !== dbPort) {
    throw new Error('프로젝트의 로컬 Supabase 주소를 확인해 주세요.');
  }
  return { env, identity, target: { ...target, id: identity.id } };
}

export function stackEnvironment(options) {
  return stackConnection(options).env;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const config = stackEnvironment();
    writeFileSync(join(projectRoot, 'frontend/.env.local'), [
      'EXPO_PUBLIC_SUPABASE_URL=' + config.API_URL,
      'EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY=' + config.PUBLISHABLE_KEY,
      'EXPO_PUBLIC_APP_MODE=mock',
      '',
    ].join('\n'), { flag: 'wx', mode: 0o600 });
    console.log('로컬 Expo 설정을 생성했습니다.');
  } catch (error) {
    if (error.code === 'EEXIST') console.log('기존 frontend/.env.local을 유지했습니다.');
    else {
      console.error('로컬 Supabase 상태를 확인할 수 없습니다. README의 실행 방법을 확인해 주세요.');
      process.exitCode = 1;
    }
  }
}
