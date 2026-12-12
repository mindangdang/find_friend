import { observePilotRequest } from '../_shared/pilot-monitoring.ts';
import { cors, json, serviceClient } from '../_shared/http.ts';
import { maxPhotoBytes, privateJpeg } from './jpeg.ts';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const headers = { ...cors, 'Cache-Control': 'private, no-store, max-age=0' };

async function limitedBytes(stream: ReadableStream<Uint8Array> | null) {
  if (stream === null) throw new Error('Missing image');
  const reader = stream.getReader();
  const bytes = new Uint8Array(maxPhotoBytes);
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return bytes.subarray(0, size);
      if (size + value.length > bytes.length) throw new Error('Photo too large');
      bytes.set(value, size);
      size += value.length;
    }
  } finally {
    await reader.cancel();
  }
}

Deno.serve(observePilotRequest('memory-photos', async (request) => {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (request.method !== 'POST') return json({ error: 'Unsupported request' }, 405);
  const args = new URL(request.url).searchParams;
  const socialing = args.get('scope') === 'socialing';
  const action = args.get('action') ?? '';
  const photoPath = (id: string) => (socialing ? 'socialing/' : '') + id + '.jpg';
  const mid = args.get('meeting');
  const photo = args.get('photo');
  try {
    const client = serviceClient();
    const storage = client.storage.from('group-memories');
    const auth = request.headers.get('Authorization');
    if (action === 'cleanup') {
      const worker = Deno.env.get('CONTENT_WORKER_SECRET');
      if (!worker || auth !== 'Bearer ' + worker) return json({ error: 'Unauthorized' }, 401);
      const { data, error } = await client.rpc('pending_memory_photo_cleanup');
      if (error) return json({ error: 'Cleanup unavailable' }, 503);
      const photos = data as string[];
      if (photos.length) {
        const { error: removeError } = await storage.remove(photos.map((id) => id + '.jpg'));
        if (removeError) return json({ error: 'Cleanup unavailable' }, 503);
        const { error: finishError } = await client.rpc('finish_memory_photo_cleanup', { photos });
        if (finishError) return json({ error: 'Cleanup unavailable' }, 503);
      }
      const shares = await client.rpc('socialing_photo', { actor: null, mid: null, photo: null, operation: 'cleanup' });
      if (shares.error) return json({ error: 'Cleanup unavailable' }, 503);
      const stale = shares.data as string[];
      if (stale.length) {
        const { error: removeError } = await storage.remove(stale.map((id) => 'socialing/' + id + '.jpg'));
        if (removeError) return json({ error: 'Cleanup unavailable' }, 503);
        for (const id of stale) {
          const result = await client.rpc('socialing_photo', { actor: null, mid: null, photo: id, operation: 'cleaned' });
          if (result.error) return json({ error: 'Cleanup unavailable' }, 503);
        }
      }
      return json({ removed: photos.length + stale.length });
    }
    if (!auth?.startsWith('Bearer ')) return json({ error: 'Unauthorized' }, 401);
    const { data: user, error: authError } = await client.auth.getUser(auth.slice(7));
    if (authError || !user.user) return json({ error: 'Unauthorized' }, 401);
    if (['list', 'upload'].includes(action) ? !uuid.test(mid ?? '') : !['read', 'delete', 'report', 'withdraw', 'restore'].includes(action) || !uuid.test(photo ?? '')) {
      return json({ error: 'Invalid photo request' }, 400);
    }
    if (socialing && !['read', 'upload', 'delete'].includes(action)) return json({ error: 'Invalid photo request' }, 400);
    const access = (operation: string, id = photo) => client.rpc(socialing ? 'socialing_photo' : 'manage_memory_photo', {
      actor: user.user!.id, mid, photo: id, operation, consent: args.get('consent') === '1',
    });
    if (action === 'upload') {
      if (request.headers.get('Content-Type') !== 'image/jpeg' || Number(request.headers.get('Content-Length')) > maxPhotoBytes) {
        return json({ error: 'JPEG required' }, 415);
      }
      const { data: reserved, error } = await access('reserve');
      if (error || !reserved?.id) return json({ error: 'Upload unavailable' }, 403);
      const path = photoPath(reserved.id);
      try {
        const bytes = privateJpeg(await limitedBytes(request.body));
        const { error: storeError } = await storage.upload(path, bytes, { contentType: 'image/jpeg', cacheControl: '0' });
        if (storeError) throw new Error('Storage unavailable');
        const { data: published, error: publishError } = await access('publish', reserved.id);
        if (publishError || !published?.allowed) throw new Error('Access changed');
        return json({ ok: true });
      } catch {
        await access('delete', reserved.id);
        await storage.remove([path]);
        return json({ error: '사진을 저장하지 못했어요.' }, 422);
      }
    }
    const { data, error } = await access(action);
    if (error || action !== 'list' && !data?.allowed) return json({ error: 'Photo unavailable' }, 404);
    if (action === 'read') {
      const { data: file, error: downloadError } = await storage.download(photoPath(photo!));
      if (downloadError) return json({ error: 'Photo unavailable' }, 404);
      return new Response(file, { headers: { ...headers, 'Content-Type': 'image/jpeg', 'X-Content-Type-Options': 'nosniff' } });
    }
    if (action === 'delete') await storage.remove([photoPath(photo!)]);
    return json(action === 'list' ? data : { ok: true });
  } catch {
    return json({ error: 'Photo service unavailable' }, 503);
  }
}));
