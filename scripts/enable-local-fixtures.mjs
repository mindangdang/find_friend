import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { relative } from 'node:path';
import { stackEnvironment } from './local-env.mjs';
import { projectRoot } from './local-db.mjs';

try {
  const v62 = process.argv[2] === '--v62';
  let options;
  if (v62) {
    const workdir = realpathSync(process.env.DONGNE_DEV_STACK_DIR);
    const apiPort = process.env.DONGNE_DEV_API_PORT;
    const dbPort = process.env.DONGNE_DEV_DB_PORT;
    if (!relative(projectRoot, workdir).startsWith('..') || !apiPort || apiPort === '54321' || !dbPort || dbPort === '54322') {
      throw new Error('V6.2 fixtures require a separate local stack.');
    }
    options = { workdir, apiPort, dbPort };
  }
  const { DB_URL } = stackEnvironment(options);
  const url = new URL(DB_URL);
  const input = v62
    ? readFileSync(new URL('../infrastructure/supabase/fixtures/v62-intents.sql', import.meta.url), 'utf8')
    : `
      insert into app_private.local_fixture_authorization(singleton)
      select true where exists (
        select 1 from auth.users where id='10000000-0000-4000-8000-000000000001'
          and email='neighbor01@example.invalid'
      ) and (select mock from app_private.runtime where singleton)
      on conflict do nothing;
      select app_private.mock();
    `;
  const result = execFileSync('psql', ['-X', '-qAt', '-v', 'ON_ERROR_STOP=1'], {
    input,
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'ignore'],
    env: { ...process.env, PGHOST: url.hostname, PGPORT: url.port, PGUSER: decodeURIComponent(url.username),
      PGPASSWORD: decodeURIComponent(url.password), PGDATABASE: url.pathname.slice(1) },
  }).trim();
  if (!v62 && result !== 't') throw new Error('Local seed is missing or mock is disabled.');
  console.log(v62 ? '별도 로컬 DB에 V6.2 체험 의도를 준비했어요.' : '로컬 테스트 데이터의 Mock 기능을 사용할 수 있어요.');
} catch {
  console.error('로컬 Supabase 연결, 마이그레이션, 테스트용 시드와 지정한 주소를 확인해 주세요.');
  process.exitCode = 1;
}
