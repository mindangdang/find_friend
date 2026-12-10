import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const ref = process.argv[2];
if (!ref) throw new Error('Usage: node scripts/benchmark-discovery.mjs <baseline commit>');
const searchPath = 'frontend/src/features/discovery/search.ts';

async function loadRanking(source) {
  const start = source.indexOf('const activityInterests:');
  const end = source.indexOf('export function searchIntent');
  assert.ok(start >= 0 && end > start, 'Expected the ranking function and its activity table');
  const { outputText } = ts.transpileModule(source.slice(start, end), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  });
  return (await import('data:text/javascript;base64,' + Buffer.from(outputText).toString('base64'))).rankLocalPrograms;
}

const previous = await loadRanking(execFileSync('git', ['show', ref + ':' + searchPath], { encoding: 'utf8' }));
const current = await loadRanking(readFileSync(searchPath, 'utf8'));
const now = Date.parse('2026-12-10T00:00:00Z');
const region = '마포구';
const usualInterests = ['walk', 'coffee', 'book'];
const regions = [region, '용산구', '서대문구', '종로구'];
const activities = ['walk', 'climbing', 'cafe-study', 'reading-club', 'cooking', 'chess'];

function sample(size) {
  let seed = 112;
  const next = (limit) => {
    seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
    return (seed >>> 16) % limit;
  };
  return Array.from({ length: size }, (_, id) => ({
    id, available: id % 8 !== 0, region: regions[next(regions.length)], activity: activities[next(activities.length)],
    startsAt: new Date(now + (next(200) - 30) * 60_000).toISOString(),
    nextStartsAt: id % 29 === 0 ? 'invalid' : null,
  }));
}

function percentile(samples, p) {
  const ranked = [...samples].sort((a, b) => a - b);
  return ranked[Math.ceil(ranked.length * p) - 1].toFixed(3);
}

for (const size of [100, 1_000, 10_000]) {
  const rows = sample(size);
  const args = [rows, region, usualInterests, now];
  const expected = previous(...args);
  const actual = current(...args);
  assert.equal(actual.length, expected.length);
  assert.ok(actual.every((row, i) => row === expected[i]));
  for (let i = 0; i < 30; i++) { previous(...args); current(...args); }
  const oldTimes = [];
  const newTimes = [];
  for (let i = 0; i < 150; i++) {
    const pairs = [[previous, oldTimes], [current, newTimes]];
    for (const [rank, times] of i % 2 ? pairs.reverse() : pairs) {
      const started = performance.now();
      rank(...args);
      times.push(performance.now() - started);
    }
  }
  console.log(`${size} programs, ${expected.length} ranked, p50/p95 ms: ${percentile(oldTimes, .5)}/${percentile(oldTimes, .95)} → ${percentile(newTimes, .5)}/${percentile(newTimes, .95)}`);
}
