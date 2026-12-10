import { observePilotRequest } from '../_shared/pilot-monitoring.ts';
import { needsPaymentLookup, signedPaymentEvent } from './webhook.ts';
import { serviceClient } from '../_shared/http.ts';
import { PortOnePayments, validPaymentId, type PaymentRecord } from './portone.ts';

function allowedOrigin() {
  try {
    const value = Deno.env.get('DONGNE_PILOT_WEB_ORIGIN') ?? '';
    const url = new URL(value);
    return url.protocol === 'https:' && url.origin === value ? value : undefined;
  } catch {
    return undefined;
  }
}

async function smallBody(request: Request, max: number) {
  const reader = request.body?.getReader();
  if (!reader) throw new Error('Body required');
  try {
    const data = new Uint8Array(max);
    let length = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) return new TextDecoder('utf-8', { fatal: true }).decode(data.subarray(0, length));
      if (value.length + length > max) throw new Error('Body too large');
      data.set(value, length);
      length += value.length;
    }
  } finally {
    await reader.cancel();
  }
}

async function authorizedWorker(candidate: string | null) {
  const secret = Deno.env.get('DONGNE_PAYMENT_WORKER_SECRET');
  if (!secret || secret.length < 32 || !candidate || candidate.length > 512) return false;
  const digest = (value: string) => crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  const [a, b] = await Promise.all([digest(secret), digest(candidate)]);
  const expected = new Uint8Array(b);
  return new Uint8Array(a).reduce((difference, byte, i) => difference | (byte ^ expected[i]), 0) === 0;
}

Deno.serve(observePilotRequest('pilot-payments', async (request) => {
  const origin = allowedOrigin();
  const path = new URL(request.url).pathname;
  const action = path.split('/').pop() || '';
  const browser = ['available', 'start', 'verify'].includes(action);
  const headers = new Headers({ 'Cache-Control': 'private, no-store', Vary: 'Origin',
    'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
    'Access-Control-Allow-Methods': 'POST, OPTIONS' });
  if (origin && request.headers.get('Origin') === origin) headers.set('Access-Control-Allow-Origin', origin);
  const respond = (data: unknown, status = 200) => Response.json(data, { headers, status });
  if (browser && (!origin || request.headers.get('Origin') !== origin)) return respond({ ok: false }, 403);
  if (browser && request.method === 'OPTIONS') return new Response(null, { headers, status: 204 });
  if (request.method !== 'POST') return respond({ ok: false }, 405);

  const apiSecret = Deno.env.get('PORTONE_API_SECRET');
  const webhookSecret = Deno.env.get('PORTONE_WEBHOOK_SECRET');
  const storeId = Deno.env.get('PORTONE_STORE_ID');
  const channelKey = Deno.env.get('PORTONE_PAYMENT_CHANNEL_KEY');
  const mode = Deno.env.get('PORTONE_PAYMENT_CHANNEL_MODE');
  const configured = Boolean(apiSecret && webhookSecret && storeId && channelKey && (mode === 'LIVE' || mode === 'TEST')
    && (Deno.env.get('DONGNE_PAYMENT_WORKER_SECRET')?.length ?? 0) >= 32);
  if (action === 'available') return respond({ available: configured });
  if (!apiSecret) return respond({ ok: false }, 503);

  try {
    const provider = new PortOnePayments(apiSecret);
    const client = serviceClient();
    async function rpc<T>(name: string, params: Record<string, unknown> = {}) {
      const result = await client.rpc(name, params);
      if (result.error) throw new Error('Payment record unavailable');
      return result.data as T;
    }
    async function lookup(id: string, actor?: string) {
      return rpc<PaymentRecord | null>('pilot_payment_lookup', { payment: id, ...(actor ? { who: actor } : {}) });
    }
    async function sync(payment: PaymentRecord) {
      const current = await provider.lookup(payment);
      if (!current || current.state === 'PENDING') return { state: payment.state, observed: current?.state };
      return {
        state: await rpc<string>('pilot_payment_observe', { payment: payment.id, pg_state: current.state,
          pg_transaction: current.transaction, pg_at: current.at, pg_paid: current.paid }),
        observed: current.state,
      };
    }
    if (action === 'webhook') {
      if (!webhookSecret) return respond({ ok: false }, 503);
      let event;
      try {
        event = await signedPaymentEvent(webhookSecret, await smallBody(request, 16_384), request.headers);
      } catch {
        return respond({ ok: false }, 401);
      }
      if (!event) return respond({ ok: true });
      const payment = await lookup(event.paymentId);
      if (payment && needsPaymentLookup(payment, event)) {
        const result = await sync(payment);
        if (result.observed === undefined || result.observed === 'PENDING') return respond({ ok: false }, 503);
      }
      return respond({ ok: true });
    }
    if (action === 'worker') {
      if (!await authorizedWorker(request.headers.get('x-pilot-worker-secret'))) return respond({ ok: false }, 401);
      const batch = await rpc<{ id: string; lease: string }[]>('pilot_payment_claim');
      const settled = await Promise.allSettled(batch.map(async ({ id, lease }) => {
        try {
          const payment = await lookup(id);
          if (!payment) return;
          const initial = await sync(payment);
          if (initial.observed === 'PAID' && ['REFUND_PENDING', 'REFUND_PROCESSING'].includes(initial.state)
            && await rpc<boolean>('pilot_payment_cancel_ready', { payment: id, worker_lease: lease })) {
            await provider.cancel(payment);
            // A webhook or the next lookup confirms the refund. The cancellation response alone is insufficient.
          }
        } finally {
          await rpc('pilot_payment_finish', { payment: id, worker_lease: lease });
        }
      }));
      return respond({ ok: true, processed: settled.length, retry: settled.filter((result) => result.status === 'rejected').length });
    }
    if (!browser) return respond({ ok: false }, 404);
    const token = request.headers.get('Authorization');
    if (!token?.startsWith('Bearer ')) return respond({ ok: false }, 401);
    const auth = await client.auth.getUser(token.slice(7));
    const actor = auth.data.user?.id;
    if (auth.error || !actor || auth.data.user?.is_anonymous) return respond({ ok: false }, 401);
    let input;
    try {
      input = JSON.parse(await smallBody(request, 1024));
      if (!input || typeof input !== 'object' || Array.isArray(input)) return respond({ ok: false }, 400);
    } catch {
      return respond({ ok: false }, 400);
    }
    if (action === 'verify') {
      if (!validPaymentId(input.paymentId)) return respond({ ok: false }, 400);
      const payment = await lookup(input.paymentId, actor);
      if (!payment) return respond({ ok: false }, 404);
      const status = payment.state === 'REFUNDED' ? payment.state : (await sync(payment)).state;
      return respond({ status, destination: payment.path });
    }
    if (!configured || !validPaymentId(input.id) || !Number.isSafeInteger(input.version) || input.agreed !== true) {
      return respond({ ok: false }, configured ? 400 : 503);
    }
    const id = await rpc<string>('pilot_payment_begin', { who: actor, pid: input.id, v: input.version,
      pg_mode: mode, pg_store: storeId, pg_channel: channelKey });
    const payment = await lookup(id, actor);
    if (!payment) return respond({ ok: false }, 404);
    const current = await sync(payment);
    if (!['PAYMENT_PENDING', 'PAYMENT_FAILED'].includes(current.state)) return respond({ status: current.state });
    await provider.prepare(payment);
    return respond({ storeId, channelKey, paymentId: payment.id, totalAmount: payment.amount,
      customer: { customerId: actor }, redirectUrl: origin + '/payment-return?checkout=' + payment.id });
  } catch {
    return respond({ ok: false }, 503);
  }
}));
