import { cors, json, serviceClient } from '../_shared/http.ts';

const localHosts = new Set(['127.0.0.1', 'localhost', 'kong', 'gateway', 'host.docker.internal']);
const rate = new Map<string, { minute: number; used: number }>();

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response(null, { headers: cors });
  const origin = new URL(Deno.env.get('SUPABASE_URL') ?? 'https://invalid.local');
  if (request.method !== 'POST' || origin.protocol !== 'http:' ||
    !(localHosts.has(origin.hostname) || origin.hostname.startsWith('supabase_kong_')) ||
    Deno.env.get('SB_REGION')) return json({ error: 'Not found' }, 404);
  try {
    const client = serviceClient();
    const { data: enabled } = await client.rpc('dev_mock_enabled');
    if (!enabled) return json({ error: 'Not found' }, 404);
    const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'local';
    const minute = Math.floor(Date.now() / 60000);
    if (rate.size >= 100) for (const [key, bucket] of rate) if (bucket.minute !== minute) rate.delete(key);
    if (!rate.has(ip) && rate.size >= 100) return json({ error: 'Try again later' }, 429);
    const bucket = rate.get(ip);
    if (bucket?.minute === minute && bucket.used >= 25) return json({ error: 'Try again later' }, 429);
    rate.set(ip, { minute, used: bucket?.minute === minute ? bucket.used + 1 : 1 });
    const { slot } = await request.json();
    if (!Number.isInteger(slot) || slot < 1 || slot > 30) return json({ error: 'Invalid account' }, 400);
    const { data: email } = await client.rpc('dev_seed_email', { slot });
    if (!email) return json({ error: 'Account unavailable' }, 404);
    const { data, error } = await client.auth.admin.generateLink({ type: 'magiclink', email });
    if (error || !data.properties?.hashed_token) return json({ error: 'Session unavailable' }, 502);
    return json({ hash: data.properties.hashed_token });
  } catch {
    return json({ error: 'Session unavailable' }, 503);
  }
});
