import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { projectRoot } from '../../../scripts/local-db.mjs';
import { stackEnvironment } from '../../../scripts/local-env.mjs';

const workdir = realpathSync(process.env.DONGNE_TEST_STACK_DIR);
const apiPort = process.env.DONGNE_TEST_API_PORT;
const dbPort = process.env.DONGNE_TEST_DB_PORT;
assert.ok(relative(projectRoot, workdir).startsWith('..'));
assert.deepEqual([apiPort, dbPort], ['61631', '61632']);
const url = new URL(stackEnvironment({ workdir, apiPort, dbPort }).DB_URL);
assert.ok(['127.0.0.1', 'localhost'].includes(url.hostname));
assert.equal(url.port, dbPort);
const env = { ...process.env, PGHOST: url.hostname, PGPORT: url.port, PGUSER: decodeURIComponent(url.username),
  PGPASSWORD: decodeURIComponent(url.password), PGDATABASE: url.pathname.slice(1) };
const query = (file) => execFileSync('psql', ['-X', '-qAt', '-F', '\t', '-v', 'ON_ERROR_STOP=1',
  '-f', fileURLToPath(new URL(file, import.meta.url))], { env, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });

if (process.env.DONGNE_SECURITY_INVENTORY === '1') process.stdout.write(query('./release-security-inventory.sql'));

query('./release-security.sql');
console.log('Release security catalog and role checks passed.');
