import { observePilotRequest } from '../_shared/pilot-monitoring.ts';
import { serviceClient } from '../_shared/http.ts';
import { maxPhotoBytes, privateJpeg } from '../memory-photos/jpeg.ts';
import { fetchIdentityVerification, identityId, validAttempt } from './identity.ts';

function configuredOrigin() {
  const value = Deno.env.get('DONGNE_PILOT_WEB_ORIGIN');
  if (!value) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.origin === value ? value : undefined;
  } catch { return undefined; }
}

async function boundedBody(request: Request, limit: number) {
  const reader = request.body?.getReader();
  if (!reader) throw new Error('Body required');
  const result = new Uint8Array(limit);
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return result.subarray(0, size);
      if (size + value.length > limit) throw new Error('Body too large');
      result.set(value, size);
      size += value.length;
    }
  } finally {
    await reader.cancel();
  }
}

async function verificationInput(request: Request) {
  try {
    const input = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await boundedBody(request, 1024)));
    return input && typeof input === 'object' && !Array.isArray(input) ? input : null;
  } catch {
    return null;
  }
}

Deno.serve(observePilotRequest('pilot-verification', async (request) => {
  const origin = configuredOrigin();
  const headers = new Headers({
    'Cache-Control': 'private, no-store', 'Vary': 'Origin',
    'Access-Control-Allow-Headers': 'authorization, content-type, apikey',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
  });
  if (origin && request.headers.get('Origin') === origin) headers.set('Access-Control-Allow-Origin', origin);
  const json = (payload: unknown, status = 200) => Response.json(payload, { status, headers });
  if (!origin || request.headers.has('Origin') && request.headers.get('Origin') !== origin) return json({ error: 'Unavailable' }, 403);
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (request.method !== 'POST') return json({ error: 'Unsupported request' }, 405);
  const action = new URL(request.url).searchParams.get('action');
  const token = request.headers.get('Authorization') ?? '';

  try {
    const client = serviceClient();
    const storage = client.storage.from('profile-photos');
    async function cleanPhotos() {
      const { data, error } = await client.rpc('pilot_profile_photo', { actor: null, operation: 'cleanup' });
      if (error || !Array.isArray(data)) throw new Error('Cleanup unavailable');
      let failed = false;
      for (const path of data) {
        const removal = await storage.remove([path]);
        if (removal.error) {
          failed = true;
          continue;
        }
        const cleaned = await client.rpc('pilot_profile_photo', { actor: null, operation: 'cleaned', object_name: path });
        if (cleaned.error) failed = true;
      }
      if (failed) throw new Error('Cleanup incomplete');
    }
    if (action === 'photo-cleanup') {
      const worker = Deno.env.get('DONGNE_PHOTO_WORKER_SECRET');
      if (!worker || worker.length < 32 || token !== 'Bearer ' + worker) return json({ error: 'Unauthorized' }, 401);
      await cleanPhotos();
      return json({ ok: true });
    }
    if (!token.startsWith('Bearer ')) return json({ error: 'Unauthorized' }, 401);
    const auth = await client.auth.getUser(token.slice(7));
    const actor = auth.data.user?.id;
    if (auth.error || !actor || auth.data.user?.is_anonymous) return json({ error: 'Unauthorized' }, 401);
    if (action === 'photo-status' || action === 'photo-upload') {
      async function photo(operation: string, object_name?: string) {
        const { data, error } = await client.rpc('pilot_profile_photo', { actor, operation, object_name });
        if (error) throw new Error('Photo operation denied');
        return data;
      }
      if (action === 'photo-status') return json(await photo('status'));
      if (request.headers.get('Content-Type') !== 'image/jpeg' ||
        new URL(request.url).searchParams.get('consent') !== '1' ||
        Number(request.headers.get('Content-Length')) > maxPhotoBytes) return json({ error: 'JPEG and consent required' }, 415);
      const bytes = privateJpeg(await boundedBody(request, maxPhotoBytes));
      const { photo: path } = await photo('reserve');
      const { error } = await storage.upload(path, bytes, { contentType: 'image/jpeg', cacheControl: '0' });
      if (error) throw new Error('Upload unavailable');
      await photo('publish', path);
      // Cleanup is separately retryable and must never undo a successful replacement.
      await cleanPhotos().catch(() => undefined);
      return json({ ok: true });
    }
    if (action === 'face-preview') {
      const target = (await verificationInput(request))?.target;
      if (!validAttempt(target)) return json({ error: 'Invalid account' }, 400);
      const { data: claims } = await client.auth.getClaims(token.slice(7));
      if (claims?.claims.aal !== 'aal2') return json({ error: 'Reauthentication required' }, 403);
      const { data, error } = await client.rpc('pilot_face_preview_for', { actor, target });
      if (error || !data?.photo) return json({ error: 'Preview unavailable' }, 403);
      const signed = await storage.createSignedUrl(data.photo, 45);
      if (signed.error) throw new Error('Preview unavailable');
      return json({ photo: data.photo, url: signed.data.signedUrl });
    }
    if (action === 'identity-change-status') {
      const { data, error } = await client.rpc('pilot_identity', { actor, operation: 'change_status' });
      if (error) throw new Error('Verification operation denied');
      return json(data);
    }
    if (action !== 'identity-start' && action !== 'identity-change-start' && action !== 'identity-verify') {
      return json({ error: 'Not found' }, 404);
    }
    const secret = Deno.env.get('PORTONE_API_SECRET');
    const storeId = Deno.env.get('PORTONE_STORE_ID');
    const channelKey = Deno.env.get('PORTONE_IDENTITY_CHANNEL_KEY');
    if (!secret || !storeId || !channelKey) return json({ error: '본인인증 공급자 설정을 기다리고 있어요.' }, 503);
    const body = await verificationInput(request);
    if (!body || (body.attempt !== undefined && !validAttempt(body.attempt))) {
      return json({ error: '본인인증 요청을 확인해 주세요.' }, 400);
    }
    async function identity(operation: string, attempt?: string, proof?: object) {
      const { data, error } = await client.rpc('pilot_identity', { actor, operation, attempt, proof });
      if (error) throw new Error('Verification operation denied');
      return data;
    }
    if (action === 'identity-start' || action === 'identity-change-start') {
      const { attempt, phoneChange } = await identity(action === 'identity-change-start' ? 'change_start' : 'start');
      return json({ storeId, channelKey, identityVerificationId: identityId(attempt),
        redirectUrl: origin + (phoneChange ? '/settings?section=phone' : '/onboarding') });
    }
    const pending = await identity('resolve', body.attempt);
    if (pending.verified) return json({ status: 'verified' });
    let result;
    try {
      result = await fetchIdentityVerification({ secret, storeId, channelKey, live: pending.environment === 'production' }, pending.attempt);
    } catch {
      return json({ error: '인증 결과를 확인하지 못했어요. 잠시 후 다시 시도해 주세요.' }, 503);
    }
    if (result.status === 'verified') await identity('finish', pending.attempt, result);
    if (result.status === 'failed') await identity('failed', pending.attempt);
    return json({ status: result.status });
  } catch {
    return json({ error: '요청을 완료하지 못했어요. 다시 시도하거나 고객지원에 문의해 주세요.' },
      action === 'photo-cleanup' ? 503 : 422);
  }
}));
