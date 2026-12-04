import { json, serviceClient } from '../_shared/http.ts';
import { verifiedBody } from '../_shared/webhook.ts';

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

Deno.serve(async (request) => {
  const suffix = new URL(request.url).pathname.split('/').at(-1);
  const identity = suffix === 'identity';
  if (request.method !== 'POST' || (!identity && suffix !== 'face')) return json({ error: 'Not found' }, 404);
  const secret = Deno.env.get(identity ? 'IDENTITY_RELAY_SECRET' : 'FACE_RELAY_SECRET');
  if (!secret || secret.length < 32) return json({ error: 'Not found' }, 404);
  try {
    const body = await verifiedBody(request, secret);
    if (!body) return json({ error: 'Invalid signature' }, 401);
    const result = JSON.parse(body) as { userId?: unknown; reference?: unknown; birthDate?: unknown; photoPath?: unknown };
    if (!result || typeof result.userId !== 'string' || !uuid.test(result.userId) ||
      typeof result.reference !== 'string' || !/^[a-zA-Z0-9_.-]{1,120}$/.test(result.reference)) {
      return json({ error: 'Invalid verification event' }, 400);
    }
    const client = serviceClient();
    if (identity) {
      if (typeof result.birthDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(result.birthDate)) return json({ error: 'Invalid verification event' }, 400);
      const { error } = await client.rpc('record_identity', {
        uid: result.userId, provider: 'identity_relay', ref: result.reference, birthday: result.birthDate,
      });
      if (error) return json({ error: 'Verification event rejected' }, 409);
    } else {
      if (typeof result.photoPath !== 'string' || !result.photoPath.startsWith(result.userId + '/') || result.photoPath.length > 200) {
        return json({ error: 'Invalid verification event' }, 400);
      }
      const { error } = await client.rpc('record_face', {
        uid: result.userId, source: 'face_relay', ref: result.reference, photo: result.photoPath,
      });
      if (error) return json({ error: 'Verification event rejected' }, 409);
    }
    return json({ ok: true });
  } catch {
    return json({ error: 'Verification event rejected' }, 400);
  }
});
