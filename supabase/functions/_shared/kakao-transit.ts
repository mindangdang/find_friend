import type { Coordinates, TransitResult } from './transit-worker.ts';

export async function kakaoTransit(key: string, from: Coordinates, to: Coordinates, request = fetch, signal?: AbortSignal): Promise<TransitResult> {
  const url = new URL('https://dapi.kakao.com/v2/routing/publictraffic');
  url.search = new URLSearchParams({
    start_x: String(from.lon), start_y: String(from.lat), end_x: String(to.lon), end_y: String(to.lat), input_coord: 'WGS84',
  }).toString();
  try {
    const response = await request(url, {
      headers: { Authorization: `KakaoAK ${key}` }, signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(4500)]) : AbortSignal.timeout(4500), redirect: 'error',
    });
    if (!response.ok) return { status: 'UNAVAILABLE' };
    const payload = await response.json();
    if (['STARTNODES_NULL', 'ENDNODES_NULL', 'EQUAL_POINTS', 'NO_RESULTS'].includes(payload?.status)) return { status: 'NO_ROUTE' };
    if (payload?.status !== 'OK' || !Array.isArray(payload.routes)) return { status: 'UNAVAILABLE' };
    const times = payload.routes.map((route: { properties?: { totalTime?: number } } | null) => route?.properties?.totalTime)
      .filter((value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= 86400);
    return times.length ? { status: 'OK', minutes: Math.ceil(Math.min(...times) / 60) } : { status: 'UNAVAILABLE' };
  } catch {
    return { status: 'UNAVAILABLE' };
  }
}
