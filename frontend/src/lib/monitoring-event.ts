import type { ErrorEvent } from '@sentry/browser';

export const browserCodes = ['unhandled', 'route', 'rpc_transport', 'rpc_contract', 'oauth_gateway', 'pass_gateway', 'payment_gateway'] as const;
export type BrowserErrorCode = typeof browserCodes[number];
export type MonitoringConfig = { origin: string; environment: 'staging' | 'production'; release: string };

export function publicSentryOrigin(dsn: string | undefined) {
  if (!dsn) return null;
  try {
    const url = new URL(dsn);
    if (url.protocol === 'https:' && !url.password && !url.port && !url.search && !url.hash
      && /^o\d+\.ingest(?:\.[a-z]{2})?\.sentry\.io$/.test(url.hostname)
      && /^[a-f0-9]{32}$/i.test(url.username) && /^\/\d+$/.test(url.pathname)) return url.origin;
  } catch { /* A misconfigured monitor must leave the app available. */ }
  return null;
}

export function filterBrowserEvent(event: ErrorEvent, config: MonitoringConfig): ErrorEvent {
  const code = browserCodes.find((candidate) => candidate === event.tags?.failure) ?? 'unhandled';
  const safeFile = (value?: string) => {
    if (!value) return undefined;
    try {
      const url = new URL(value, config.origin);
      if (url.origin === config.origin && /^\/_expo\/static\/js\/web\/[\w.-]+\.js$/.test(url.pathname)) {
        return url.origin + url.pathname;
      }
    } catch { /* Unrecognized stack frames are omitted. */ }
    return undefined;
  };
  const frames = (event.exception?.values?.[0]?.stacktrace?.frames ?? []).slice(-20).flatMap((frame) => {
    const filename = safeFile(frame.filename);
    if (!filename || !Number.isInteger(frame.lineno) || !Number.isInteger(frame.colno)) return [];
    return [{ filename, lineno: frame.lineno, colno: frame.colno, in_app: true }];
  });
  // Rebuild from fixed fields. Messages, arbitrary tag values, URL parameters, request data and breadcrumbs never leave the browser.
  return {
    type: undefined, event_id: event.event_id, timestamp: event.timestamp, platform: 'javascript', level: 'error',
    environment: config.environment, release: config.release, tags: { failure: code },
    fingerprint: [code, ...frames.slice(-1).map(({ filename, lineno, colno }) => `${filename}:${lineno}:${colno}`)],
    exception: { values: [{ type: 'FindFriendWebError', value: code, stacktrace: frames.length ? { frames } : undefined }] },
  };
}
