import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';

const alreadyRunning = () => new Error('체험 명령이 이미 실행 중입니다. 체험을 열었던 터미널에서 Ctrl+C로 종료할 수 있어요.');

function processes() {
  return execFileSync('ps', ['-ax', '-o', 'pid=', '-o', 'args='], { encoding: 'utf8' });
}

function startedAt(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return undefined;
  try {
    return execFileSync('ps', ['-p', String(pid), '-o', 'lstart='], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || undefined;
  } catch (error) {
    if (error.status !== 1) throw error;
    return undefined;
  }
}

export async function acquireDemoLock({ directory, project, port, onRecovery = () => {} }) {
  // The OS releases this listener even on SIGKILL. It also serializes recovery
  // and ownership publication, so contenders cannot remove one another's lock.
  const guard = createServer((socket) => socket.destroy());
  guard.listen({ host: '127.0.0.1', port, exclusive: true });
  try {
    await once(guard, 'listening');
  } catch (error) {
    if (error.code === 'EADDRINUSE') throw alreadyRunning();
    throw error;
  }
  const ownerPath = join(directory, 'process.json');
  const pendingPath = join(dirname(directory), '.pending-demo-owner');
  try {
    const current = startedAt(process.pid);
    if (!current) throw new Error('현재 체험 프로세스를 확인할 수 없습니다.');
    if (lstatSync(pendingPath, { throwIfNoEntry: false })) unlinkSync(pendingPath);
    const lock = lstatSync(directory, { throwIfNoEntry: false });
    if (lock) {
      if (!lock.isDirectory()) throw new Error('체험 실행 잠금 경로를 확인해 주세요.');
      const entries = readdirSync(directory);
      if (entries.length === 1 && entries[0] === 'process.json' && lstatSync(ownerPath).isFile()) {
        const owner = JSON.parse(readFileSync(ownerPath, 'utf8'));
        if (owner.project !== project || typeof owner.started !== 'string' || !owner.started ||
          !Number.isSafeInteger(owner.pid) || owner.pid <= 0) {
          throw new Error('체험 실행 잠금의 소유자를 확인할 수 없습니다.');
        }
        if (startedAt(owner.pid) === owner.started) throw alreadyRunning();
        unlinkSync(ownerPath);
      } else if (!entries.length) {
        // V9.2 kept an empty directory. Be conservative if an older command
        // could still own it, including commands running from another checkout.
        const legacy = processes().split('\n').some((line) => {
          const match = line.trim().match(/^(\d+)\s+(?:\S*\/)?node\s+.*\bscripts\/demo\.mjs\s+(start|reset)(?:\s|$)/);
          return match && Number(match[1]) !== process.pid;
        });
        if (legacy) throw alreadyRunning();
      } else {
        throw new Error('체험 실행 잠금 폴더의 내용을 확인해 주세요.');
      }
      rmdirSync(directory);
      onRecovery();
    }
    mkdirSync(directory, { mode: 0o700 });
    try {
      writeFileSync(pendingPath, JSON.stringify({ pid: process.pid, started: current, project }), { flag: 'wx', mode: 0o600 });
      renameSync(pendingPath, ownerPath);
    } catch (error) {
      if (!readdirSync(directory).length) rmdirSync(directory);
      throw error;
    }
    return () => {
      try {
        unlinkSync(ownerPath);
        rmdirSync(directory);
      } finally {
        guard.close();
      }
    };
  } catch (error) {
    guard.close();
    throw error;
  }
}
