import { execFileSync } from 'node:child_process';
import { stackEnvironment } from './local-env.mjs';

try {
  const { DB_URL } = stackEnvironment();
  const url = new URL(DB_URL);
  const enabled = execFileSync('psql', ['-X', '-qAt', '-v', 'ON_ERROR_STOP=1'], {
    input: `
      insert into app_private.local_fixture_authorization(singleton)
      select true where exists (
        select 1 from auth.users where id='10000000-0000-4000-8000-000000000001'
          and email='neighbor01@example.invalid'
      ) and (select mock from app_private.runtime where singleton)
      on conflict do nothing;
      select app_private.mock();
    `,
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'ignore'],
    env: { ...process.env, PGHOST: url.hostname, PGPORT: url.port, PGUSER: decodeURIComponent(url.username),
      PGPASSWORD: decodeURIComponent(url.password), PGDATABASE: url.pathname.slice(1) },
  }).trim();
  if (enabled !== 't') throw new Error('Local seed is missing or mock is disabled.');
  console.log('로컬 테스트 데이터의 Mock 기능을 사용할 수 있어요.');
} catch {
  console.error('로컬 Supabase 연결, V3 마이그레이션과 기존 테스트용 시드를 확인해 주세요.');
  process.exitCode = 1;
}
