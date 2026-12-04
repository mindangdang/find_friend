import assert from 'node:assert/strict';
import { test } from 'node:test';
import { kakaoTransit } from '../../../infrastructure/supabase/functions/_shared/kakao-transit.ts';

const from = { lat: 37.56, lon: 126.92 };
const to = { lat: 37.58, lon: 127.01 };

test('Kakao uses WGS84 longitude and latitude, rounds seconds and handles each direction independently', async () => {
  const simulated = async (url, options) => {
    assert.equal(url.origin + url.pathname, 'https://dapi.kakao.com/v2/routing/publictraffic');
    assert.equal(url.searchParams.get('input_coord'), 'WGS84');
    assert.equal(options.headers.Authorization, 'KakaoAK synthetic');
    assert.equal(options.redirect, 'error');
    const start = url.searchParams.get('start_x');
    assert.equal(url.searchParams.get('start_y'), start === '126.92' ? '37.56' : '37.58');
    assert.equal(url.searchParams.get('end_x'), start === '126.92' ? '127.01' : '126.92');
    const seconds = start === '126.92' ? 10800 : 10801;
    return Response.json({ status: 'OK', routes: [{ properties: { totalTime: seconds + 45 } }, { properties: { totalTime: seconds } }] });
  };
  assert.deepEqual(await kakaoTransit('synthetic', from, to, simulated), { status: 'OK', minutes: 180 });
  assert.deepEqual(await kakaoTransit('synthetic', to, from, simulated), { status: 'OK', minutes: 181 });
});

test('Kakao route failure, quota and malformed results do not invent travel times', async () => {
  const cases = [
    [() => Response.json({ status: 'NO_RESULTS' }), 'NO_ROUTE'],
    [() => Response.json({ status: 'ENDNODES_NULL' }), 'NO_ROUTE'],
    [() => Response.json({ status: 'INVALID_REQUEST' }), 'UNAVAILABLE'],
    [() => Response.json({ status: 'OK', routes: [] }), 'UNAVAILABLE'],
    [() => Response.json({ status: 'OK', routes: [{ properties: { totalTime: '30' } }] }), 'UNAVAILABLE'],
    [() => new Response(null, { status: 429 }), 'UNAVAILABLE'],
    [() => { throw new TypeError('network failure'); }, 'UNAVAILABLE'],
  ];
  for (const [fetchRoute, status] of cases) {
    assert.deepEqual(await kakaoTransit('synthetic', from, to, fetchRoute), { status });
  }
});

test('route batches deduplicate leases and isolate stale or failing directions', async () => {
  const { processTransitBatch } = await import('../../../infrastructure/supabase/functions/_shared/transit-worker.ts');
  const id = (n) => '10000000-0000-4000-8000-' + String(n).padStart(12, '0');
  const jobs = Array.from({ length: 5 }, (_, n) => ({
    fromId: id(n + 1), toId: id(99), fromRevision: id(100), toRevision: id(101), leaseId: id(n + 200),
    from: { lat: n + 30, lon: 126.92 }, to,
  }));
  const called = [];
  const saved = [];
  let running = 0;
  let maxRunning = 0;
  const provider = async (origin) => {
    called.push(origin.lat);
    running += 1;
    maxRunning = Math.max(running, maxRunning);
    await Promise.resolve();
    running -= 1;
    if (origin.lat === 32) throw new Error('simulated provider failure');
    if (origin.lat === 33) return { status: 'UNAVAILABLE' };
    return { status: 'NO_ROUTE' };
  };
  const signal = new AbortController().signal;
  const outcome = await processTransitBatch([...jobs, jobs[0]], provider, signal,
    async (job) => job.leaseId !== jobs[1].leaseId, async (job, result) => {
      saved.push([job.leaseId, result.status]);
      return true;
    });
  assert.deepEqual(outcome, { updated: 2, hasMore: true });
  assert.deepEqual(called, [30, 32, 33, 34]);
  assert.deepEqual(saved, [[jobs[0].leaseId, 'NO_ROUTE'], [jobs[4].leaseId, 'NO_ROUTE']]);
  assert.ok(maxRunning <= 3);
  await assert.rejects(processTransitBatch([{ ...jobs[0], from: { lat: 91, lon: 1 } }],
    provider, signal, async () => true, async () => true), /Invalid transit batch/);
});
