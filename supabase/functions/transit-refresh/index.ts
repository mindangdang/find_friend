import { cors, json, serviceClient } from '../_shared/http.ts';
import { ODsayTransitRoutingProvider, type Coordinates } from '../_shared/providers.ts';

type Task = { fromId: string; toId: string; fromRevision: string; toRevision: string; from: Coordinates; to: Coordinates };

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response(null, { headers: cors });
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  try {
    const client = serviceClient();
    const token = request.headers.get('Authorization')?.match(/^Bearer (.+)$/i)?.[1];
    if (!token) return json({ error: 'Unauthorized' }, 401);
    const { data: { user }, error } = await client.auth.getUser(token);
    if (error || !user) return json({ error: 'Unauthorized' }, 401);
    const key = Deno.env.get('ODSAY_API_KEY');
    if (!key) return json({ updated: 0, enabled: false });
    const routing = new ODsayTransitRoutingProvider(key);
    const { data, error: claimError } = await client.rpc('claim_routes', { uid: user.id });
    if (claimError) return json({ error: 'Route refresh unavailable' }, 429);
    let updated = 0;
    const tasks = data as Task[];
    for (let start = 0; start < tasks.length; start += 3) {
      await Promise.allSettled(tasks.slice(start, start + 3).map(async (route) => {
        const minutes = await routing.minutes(route.from, route.to);
        if (minutes === null) return;
        const result = await client.rpc('store_route', {
          a: route.fromId, b: route.toId, ar: route.fromRevision, br: route.toRevision, travel_minutes: minutes,
        });
        if (!result.error) updated += 1;
      }));
    }
    return json({ updated, enabled: true, hasMore: tasks.length === 12 });
  } catch {
    return json({ error: 'Route refresh unavailable' }, 503);
  }
});
