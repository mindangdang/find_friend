import { observePilotRequest } from '../_shared/pilot-monitoring.ts';
import { createRemoteJWKSet, jwtVerify } from 'npm:jose@6.2.3';
import { serviceClient } from '../_shared/http.ts';
import { appleEvent } from './claims.ts';

const issuer = 'https://appleid.apple.com';
const keys = createRemoteJWKSet(new URL(issuer + '/auth/keys'));

Deno.serve(observePilotRequest('pilot-apple-events', async (request) => {
  const reply = (status: number) => new Response(null, { status, headers: { 'Cache-Control': 'no-store' } });
  if (request.method !== 'POST') return reply(405);
  const audience = Deno.env.get('APPLE_NOTIFICATION_AUDIENCE');
  if (!audience) return reply(503);
  const reader = request.body?.getReader();
  if (!reader) return reply(400);
  let command;
  try {
    const buffer = new Uint8Array(8192);
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (size + value.byteLength > buffer.length) return reply(413);
      buffer.set(value, size);
      size += value.length;
    }
    const { payload: token } = JSON.parse(new TextDecoder().decode(buffer.subarray(0, size)));
    if (typeof token !== 'string') return reply(400);
    const { payload } = await jwtVerify(token, keys, {
      issuer, audience, algorithms: ['RS256'], requiredClaims: ['iat','jti'],
      maxTokenAge: '7d', clockTolerance: '60s',
    });
    command = appleEvent(payload);
  } catch {
    return reply(400);
  } finally { await reader.cancel(); }
  try {
    const { error } = await serviceClient().rpc('pilot_apple_event', command);
    return reply(error ? 503 : 204);
  } catch { return reply(503); }
}));
