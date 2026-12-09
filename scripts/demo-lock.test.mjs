import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { acquireDemoLock } from './demo-lock.mjs';

test('demo protects a live owner and recovers an interrupted start without touching its state', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'find-friend-demo-lock-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const directory = join(root, 'in-use');
  const notice = join(root, 'demo-state');
  writeFileSync(notice, 'keep');
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  const config = { directory, project: root, port };

  const script = `import { acquireDemoLock } from ${JSON.stringify(new URL('./demo-lock.mjs', import.meta.url).href)};
    await acquireDemoLock(${JSON.stringify(config)}); process.send('ready');`;
  const child = spawn(process.execPath, ['--input-type=module', '-e', script], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
  const exited = once(child, 'exit');
  try {
    const ready = await Promise.race([once(child, 'message'), exited.then(() => [])]);
    assert.equal(ready[0], 'ready');
    await assert.rejects(acquireDemoLock(config), /이미 실행 중/);
    assert.equal(JSON.parse(readFileSync(join(directory, 'process.json'), 'utf8')).pid, child.pid);
  } finally {
    child.kill('SIGKILL');
    await exited;
  }
  let recovered = 0;
  const onRecovery = () => { recovered++; };
  writeFileSync(join(root, '.pending-demo-owner'), '{');
  (await acquireDemoLock({ ...config, onRecovery }))();
  assert.equal(recovered, 1);
  assert.equal(existsSync(join(root, '.pending-demo-owner')), false);
  assert.equal(existsSync(directory), false);
  assert.equal(readFileSync(notice, 'utf8'), 'keep');
});
