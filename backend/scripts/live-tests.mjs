import { spawnSync } from 'node:child_process';
import { loadBackendEnvironment, modelApiKey } from './model.mjs';

loadBackendEnvironment();
const run = spawnSync('uv', ['run', '--locked', '--project', 'backend', 'pytest', 'backend/tests', '-m', 'live'], {
  env: { ...process.env, DONGNE_AI_LIVE: '1', LLM_API_KEY: modelApiKey() },
  stdio: 'inherit',
});
if (run.error) throw run.error;
process.exitCode = run.status ?? 1;
