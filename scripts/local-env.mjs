import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export function stackEnvironment({ workdir, apiPort = '54321', dbPort = '54322' } = {}) {
  const args = ['exec', '--yes', '--package=supabase@3.5.0', '--',
    'supabase', 'stack', 'status', '--output-format', 'json'];
  if (workdir) args.push('--workdir', workdir);
  const result = execFileSync('npm', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  const env = JSON.parse(result).env;
  const address = new URL(env.API_URL);
  const database = new URL(env.DB_URL);
  const loopback = (url) => ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (!loopback(address) || address.port !== apiPort || !loopback(database) || database.port !== dbPort) {
    throw new Error('프로젝트의 로컬 Supabase 주소를 확인해 주세요.');
  }
  return env;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const config = stackEnvironment();
    writeFileSync('.env.local', [
      'EXPO_PUBLIC_SUPABASE_URL=' + config.API_URL,
      'EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY=' + config.PUBLISHABLE_KEY,
      'EXPO_PUBLIC_APP_MODE=mock',
      '',
    ].join('\n'), { flag: 'wx', mode: 0o600 });
    console.log('로컬 Expo 설정을 생성했습니다.');
  } catch (error) {
    if (error.code === 'EEXIST') console.log('기존 .env.local을 유지했습니다.');
    else {
      console.error('로컬 Supabase 상태를 확인할 수 없습니다. README의 실행 방법을 확인해 주세요.');
      process.exitCode = 1;
    }
  }
}
