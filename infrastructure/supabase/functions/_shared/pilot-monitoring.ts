import { serviceClient } from './http.ts';

const operations = {
  'pilot-payments': ['available', 'start', 'verify', 'webhook', 'worker'],
  'pilot-verification': ['identity-start', 'identity-verify', 'identity-change-start', 'identity-change-status', 'face-preview', 'photo-status', 'photo-upload', 'photo-cleanup'],
  'pilot-apple-events': ['notification'],
  'memory-photos': ['photo'],
} as const;
type FunctionName = keyof typeof operations;
type Failure = 'UPSTREAM_OR_DATABASE' | 'HANDLER' | 'WORKER_RETRY' | 'HEARTBEAT_WRITE'
  | 'PAYMENT_REVIEW' | 'REFUND_FAILED' | 'REFUND_DELAYED' | 'PAYMENT_RECHECK_OVERDUE' | 'MAINTENANCE_STALE';

function configuration() {
  const environment = Deno.env.get('DONGNE_OBSERVABILITY_ENV');
  const release = Deno.env.get('DONGNE_RELEASE_SHA');
  if ((environment !== 'staging' && environment !== 'production') || !release || !/^[0-9a-f]{40}$/.test(release)) return null;
  return { environment, release };
}

export function envelopeDestination(value?: string) {
  if (!value) return null;
  try {
    const dsn = new URL(value);
    if (dsn.protocol !== 'https:' || dsn.password || dsn.port || dsn.search || dsn.hash
      || !/^o\d+\.ingest(?:\.[a-z]{2})?\.sentry\.io$/.test(dsn.hostname)
      || !/^[a-f0-9]{32}$/i.test(dsn.username) || !/^\/\d+$/.test(dsn.pathname)) return null;
    return dsn.origin + '/api' + dsn.pathname + '/envelope/';
  } catch { return null; }
}

export function observePilotRequest(name: FunctionName, handler: (request: Request) => Promise<Response>) {
  const lastReport = new Map<string, number>();
  return async (request: Request) => {
    const started = performance.now();
    const url = new URL(request.url);
    const operation = name === 'pilot-payments' ? url.pathname.split('/').pop()
      : name === 'pilot-verification' ? url.searchParams.get('action')
      : operations[name][0];
    const known = (operations[name] as readonly (string | null | undefined)[]).includes(operation);
    const provider = name === 'pilot-payments' || operation?.startsWith('identity-') ? 'portone'
      : name === 'pilot-apple-events' ? 'apple' : 'supabase';
    const config = configuration();
    const id = crypto.randomUUID().replaceAll('-', '');
    let response: Response;
    let thrown = false;
    try { response = await handler(request); }
    catch {
      thrown = true;
      response = Response.json({ error: 'Unavailable' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
    }

    const worker = known && request.method === 'POST' && response.ok
      ? operation === 'worker' ? 'payments' : operation === 'photo-cleanup' ? 'photos' : null : null;
    if (!known || (!worker && response.status < 500)) return response;
    const durationMs = Math.round(performance.now() - started);
    async function report(code: Failure, retries = 0) {
      const now = Date.now();
      const key = `${operation}:${code}`;
      if (now - (lastReport.get(key) ?? 0) < 60_000) return;
      lastReport.set(key, now);
      const fields = {
        function: name, errorCode: code, operation, provider, status: response.status, durationMs, retries,
        trace: id, ...config,
      };
      console.error(JSON.stringify(fields));
      if (!config) return;
      const dsn = Deno.env.get('SENTRY_EDGE_DSN');
      const endpoint = envelopeDestination(dsn);
      if (!endpoint) return;
      const eventId = crypto.randomUUID().replaceAll('-', '');
      await fetch(endpoint, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(1500),
        headers: { 'Content-Type': 'application/x-sentry-envelope' },
        body: [
          JSON.stringify({ dsn, event_id: eventId, sent_at: new Date().toISOString() }),
          JSON.stringify({ type: 'event' }),
          JSON.stringify({ ...config, event_id: eventId, timestamp: now / 1000, platform: 'javascript', level: 'error',
            message: code, tags: { function: name, operation, provider, failure: code }, extra: fields,
            fingerprint: [name, operation, code] }),
        ].join('\n'),
      }).catch(() => undefined);
    }
    const workerResponse = worker === 'payments' ? response.clone() : null;
    const work = async () => {
      if (!worker) { await report(thrown ? 'HANDLER' : 'UPSTREAM_OR_DATABASE'); return; }
      const { data, error } = await serviceClient().rpc('pilot_health', { action: 'heartbeat', worker });
      if (error) { await report('HEARTBEAT_WRITE'); return; }
      if (worker === 'payments') {
        const batch = await workerResponse?.json().catch(() => null);
        const retry = batch?.retry;
        const finance = data?.finance;
        const alerts: Promise<void>[] = [];
        if (Number.isInteger(retry) && retry > 0 && retry <= 50) alerts.push(report('WORKER_RETRY', retry));
        if (finance?.paymentReview > 0) alerts.push(report('PAYMENT_REVIEW'));
        if (finance?.refundFailed > 0) alerts.push(report('REFUND_FAILED'));
        if (finance?.refundDelayed > 0) alerts.push(report('REFUND_DELAYED'));
        if (finance?.paymentRecheckDue > 0) alerts.push(report('PAYMENT_RECHECK_OVERDUE'));
        if ((data?.cron && Object.values(data.cron).some((job) => (job as { healthy: boolean }).healthy === false))
          || data?.workers?.photos?.healthy === false) alerts.push(report('MAINTENANCE_STALE'));
        await Promise.all(alerts);
      }
    };
    const background = work().catch(() => report(worker ? 'HEARTBEAT_WRITE' : 'HANDLER')).catch(() => undefined);
    const runtime = (globalThis as typeof globalThis & { EdgeRuntime?: { waitUntil(task: Promise<void>): void } }).EdgeRuntime;
    if (runtime) runtime.waitUntil(background);
    else await background;
    return response;
  };
}
