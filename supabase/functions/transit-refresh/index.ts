import { cors, json, serviceClient } from '../_shared/http.ts';
import { kakaoTransit } from '../_shared/kakao-transit.ts';

type Coordinates = { lat: number; lon: number };
type Task = { fromId: string; toId: string; fromRevision: string; toRevision: string; from: Coordinates; to: Coordinates };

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
    const { data, error } = await client.rpc('claim_kakao_routes', { uid });
    if (error || !Array.isArray(data)) return json({ error: 'Route refresh unavailable' }, 429);
    const tasks = data as Task[];
    let updated = 0;
    for (let start = 0; start < tasks.length; start += 3) {
      const stored = await Promise.all(tasks.slice(start, start + 3).map(async (route) => {
        const args = { a: route.fromId, b: route.toId, ar: route.fromRevision, br: route.toRevision };
        const current = await client.rpc('kakao_route_current', args);
        if (current.error || current.data !== true) return false;
        const result = await kakaoTransit(key, route.from, route.to);
        if (result.status === 'UNAVAILABLE') return false;
        const { error: storeError } = await client.rpc('store_kakao_route', {
          ...args,
          travel_minutes: result.status === 'OK' ? result.minutes : null, outcome: result.status,
        });
        return !storeError;
      }));
      updated += stored.filter(Boolean).length;
    }
    return json({ updated, enabled: true, hasMore: tasks.length === 12 });
  } catch {
    return json({ error: 'Route refresh unavailable' }, 503);
  }
});
