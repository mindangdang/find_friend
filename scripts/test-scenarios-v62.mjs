import { spawnSync } from 'node:child_process';

const scenarios = new Map([
  ['backend', { script: 'test:backend' }],
  ['browser', { script: 'test:e2e', env: { DONGNE_E2E_V62: '1' } }],
  ['db', { script: 'test:db' }],
]);
const selection = process.argv.slice(2);
const requested = selection.length ? selection : ['all'];
if (requested.some((scenario) => scenario !== 'all' && !scenarios.has(scenario))) {
  console.error('실행할 검사를 선택해 주세요. all, backend, db, browser');
  process.exit(2);
}

let failed = false;
for (const name of new Set(requested.includes('all') ? scenarios.keys() : requested)) {
  const { script, env } = scenarios.get(name);
  const result = spawnSync('npm', ['run', script], {
    stdio: 'inherit',
    env: { ...process.env, ...env },
  });
  if (result.error) console.error(result.error.message);
  failed ||= result.status !== 0;
}
process.exitCode = Number(failed);
