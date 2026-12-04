import assert from 'node:assert/strict';
import { test } from 'node:test';
import { kakaoTransit } from '../../supabase/functions/_shared/kakao-transit.ts';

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
