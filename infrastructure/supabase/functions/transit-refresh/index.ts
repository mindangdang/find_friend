import { cors, json, serviceClient } from '../_shared/http.ts';
import { kakaoTransit } from '../_shared/kakao-transit.ts';

import { processTransitBatch } from '../_shared/transit-worker.ts';

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response(null, { headers: cors });
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  try {
    const client = serviceClient();
    const token = request.headers.get('Authorization')?.match(/^Bearer (.+)$/i)?.[1];
    if (!token) return json({ error: 'Unauthorized' }, 401);
    const workerSecret = Deno.env.get('TRANSIT_WORKER_SECRET');
    let uid: string | null = null;
    if (!workerSecret || token !== workerSecret) {
      const { data: { user }, error } = await client.auth.getUser(token);
      if (error || !user) return json({ error: 'Unauthorized' }, 401);
      uid = user.id;
    }
    const key = Deno.env.get('KAKAO_MAP_REST_API_KEY');
    if (Deno.env.get('KAKAO_TRANSIT_ENABLED') !== 'true' || !key) return json({ updated: 0, enabled: false });
    const signal = AbortSignal.timeout(12500);
    const { data, error } = await client.rpc('claim_kakao_routes', { uid }).abortSignal(signal);
    if (error) return json({ error: 'Route refresh unavailable' }, 429);
    const args = (route: { fromId: string; toId: string; fromRevision: string; toRevision: string; leaseId: string }) => ({
      a: route.fromId, b: route.toId, ar: route.fromRevision, br: route.toRevision, lease_id: route.leaseId,
    });
    const summary = await processTransitBatch(data, (from, to, deadline) => kakaoTransit(key, from, to, fetch, deadline), signal,
      async (route) => {
        const current = await client.rpc('kakao_route_current', args(route)).abortSignal(signal);
        return !current.error && current.data === true;
      },
      async (route, result) => {
        const stored = await client.rpc('store_kakao_route', {
          ...args(route), travel_minutes: result.status === 'OK' ? result.minutes : null, outcome: result.status,
        }).abortSignal(signal);
        return !stored.error && stored.data === true;
      });
    return json({ ...summary, enabled: true });
  } catch {
    return json({ error: 'Route refresh unavailable' }, 503);
  }
});
