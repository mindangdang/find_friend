import { json, serviceClient } from '../_shared/http.ts';

type PushJob = {
  id: string;
  attempt: number;
  messages: { to: string; title: string; body: string; data: { path?: string } }[];
};
type Ticket = { status?: string; details?: { error?: string } };

Deno.serve(async (request) => {
  const worker = Deno.env.get('PUSH_WORKER_SECRET');
  if (request.method !== 'POST' || !worker || request.headers.get('Authorization') !== 'Bearer ' + worker)
    return json({ error: 'Unauthorized' }, 401);
  try {
    const client = serviceClient();
    const { data, error } = await client.rpc('claim_push');
    if (error) return json({ error: 'Queue unavailable' }, 503);
    const jobs = data as PushJob[];
    const entries = jobs.flatMap(({ id, messages }) => messages.map((message) => ({ id, message })));
    const retry = new Set<string>();
    const expired = new Set<string>();
    const accessToken = Deno.env.get('EXPO_ACCESS_TOKEN');
    for (let start = 0; start < entries.length; start += 100) {
      const batch = entries.slice(start, start + 100);
      try {
        const response = await fetch('https://exp.host/--/api/v2/push/send', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...(accessToken ? { Authorization: 'Bearer ' + accessToken } : {}) },
          body: JSON.stringify(batch.map(({ message }) => message)),
          signal: AbortSignal.timeout(8000),
        });
        if (!response.ok) throw new Error('Push gateway error');
        const { data: tickets } = await response.json() as { data?: Ticket[] };
        if (!tickets || tickets.length !== batch.length) throw new Error('Push tickets unavailable');
        tickets.forEach((ticket, index) => {
          if (ticket.details?.error === 'DeviceNotRegistered') expired.add(batch[index].message.to);
          else if (ticket.status !== 'ok') retry.add(batch[index].id);
        });
      } catch {
        batch.forEach(({ id }) => retry.add(id));
      }
    }
    if (expired.size) await client.from('device_tokens').delete().in('token', [...expired]);
    const completed = jobs.filter(({ id }) => !retry.has(id)).map(({ id, attempt }) => ({ id, attempt }));
    const { error: finishError } = await client.rpc('finish_push', { batch: completed });
    if (finishError) return json({ error: 'Queue unavailable' }, 503);
    return json({ completed: completed.length, retry: retry.size });
  } catch {
    return json({ error: 'Push dispatch unavailable' }, 503);
  }
});
