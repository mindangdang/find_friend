import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';

const version = process.env.DONGNE_SCENARIOS_VERSION ?? '6.2';
const browserVersion = 'DONGNE_E2E_V' + version.replaceAll('.', '');
const database = { '7': 'test:db:v7', '8.1': 'test:db:v81', '8.2': 'test:db:v82', '8.3': 'test:db:v83' };
const scenarios = new Map([
  ['backend', { script: 'test:backend' }],
  ['browser', { script: 'test:e2e', env: { [browserVersion]: '1' } }],
  ['db', { script: database[version] ?? 'test:db' }],
  ...(database[version] ? [['frontend', { script: 'test' }]] : []),
]);
const selection = process.argv.slice(2);
const requested = selection.length ? selection : ['all'];
if (requested.some((scenario) => scenario !== 'all' && !scenarios.has(scenario))) {
  console.error('실행할 검사를 선택해 주세요. all, ' + [...scenarios.keys()].join(', '));
  process.exit(2);
}

const selected = new Set(requested.includes('all') ? scenarios.keys() : requested);
if (version !== '6.2' && selected.has('db') && selected.has('browser')) {
  const { DONGNE_TEST_STACK_DIR, DONGNE_E2E_STACK_DIR, DONGNE_TEST_API_PORT = '54321', DONGNE_E2E_API_PORT } = process.env;
  try {
    if (!DONGNE_TEST_STACK_DIR || !DONGNE_E2E_STACK_DIR || !DONGNE_E2E_API_PORT ||
        DONGNE_TEST_API_PORT === DONGNE_E2E_API_PORT || realpathSync(DONGNE_TEST_STACK_DIR) === realpathSync(DONGNE_E2E_STACK_DIR)) {
      throw new Error();
    }
  } catch {
    console.error(`전체 V${version} 검사에는 서로 다른 임시 DB와 API 포트가 필요합니다. docs/TESTING.md를 참고해 주세요.`);
    process.exit(2);
  }
}

let failed = false;
for (const name of selected) {
  const { script, env } = scenarios.get(name);
  const result = spawnSync('npm', ['run', script], {
    stdio: 'inherit',
    env: { ...process.env, ...env },
  });
  if (result.error) console.error(result.error.message);
  failed ||= result.status !== 0;
}
process.exitCode = Number(failed);
