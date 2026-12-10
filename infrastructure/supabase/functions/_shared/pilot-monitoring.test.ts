import { envelopeDestination, observePilotRequest } from './pilot-monitoring.ts';

Deno.test('Edge failure envelopes contain only generated metadata and deduplicate across matching errors', async () => {
  const dsn = 'https://' + '1'.repeat(32) + '@o123.ingest.us.sentry.io/456';
  if (envelopeDestination(dsn) !== 'https://o123.ingest.us.sentry.io/api/456/envelope/'
    || envelopeDestination(dsn.replace('sentry.io', 'sentry.io.example.invalid'))) throw new Error('Invalid DSN routing');
  const env = { DONGNE_OBSERVABILITY_ENV: 'staging', DONGNE_RELEASE_SHA: 'a'.repeat(40), SENTRY_EDGE_DSN: dsn };
  const earlier = Object.keys(env).map((key) => [key, Deno.env.get(key)] as const);
  for (const [key, value] of Object.entries(env)) Deno.env.set(key, value);
  const originalFetch = globalThis.fetch;
  const originalLog = console.error;
  const packets: string[] = [];
  const entries: string[] = [];
  globalThis.fetch = (_input, init) => {
    packets.push(String(init?.body));
    return Promise.reject(new Error('Synthetic monitor network outage'));
  };
  console.error = (entry) => { entries.push(String(entry)); };
  try {
    const marker = 'private-phone-chat-coordinate-token-fixture';
    const handler = observePilotRequest('pilot-verification', () => Promise.reject(new Error(marker)));
    for (let i = 0; i < 2; i++) {
      const response = await handler(new Request('https://gateway.invalid/test?action=identity-verify&code=' + marker, {
        method: 'POST', headers: { Authorization: marker, Cookie: marker }, body: marker,
      }));
      if (response.status !== 503 || (await response.text()).includes(marker)) throw new Error('Unsafe failure response');
    }
    if (packets.length !== 1 || entries.length !== 1 || [...packets, ...entries].join('').includes(marker)) {
      throw new Error('Duplicate or private telemetry');
    }
    const event = JSON.parse(packets[0].split('\n')[2]);
    if (event.environment !== env.DONGNE_OBSERVABILITY_ENV || event.release !== env.DONGNE_RELEASE_SHA
      || event.tags.failure !== 'HANDLER' || event.tags.operation !== 'identity-verify') throw new Error('Missing event metadata');
  } finally {
    globalThis.fetch = originalFetch;
    console.error = originalLog;
    for (const [key, value] of earlier) {
      if (value === undefined) Deno.env.delete(key);
      else Deno.env.set(key, value);
    }
  }
});
