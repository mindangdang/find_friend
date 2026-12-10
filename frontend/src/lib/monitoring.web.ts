import { captureException, globalHandlersIntegration, init } from '@sentry/browser';
import { filterBrowserEvent, publicSentryOrigin, type BrowserErrorCode } from './monitoring-event';

let enabled = false;
const previous = new Map<string, number>();

if (typeof window !== 'undefined') {
  const dsn: string | undefined = process.env.EXPO_PUBLIC_SENTRY_DSN;
  const environment: string | undefined = process.env.EXPO_PUBLIC_DEPLOYMENT_ENV;
  const release: string | undefined = process.env.EXPO_PUBLIC_RELEASE_SHA;
  const origin: string | undefined = process.env.EXPO_PUBLIC_PILOT_ORIGIN;
  if (publicSentryOrigin(dsn) && origin === window.location.origin && release && /^[0-9a-f]{40}$/.test(release)
    && (environment === 'staging' || environment === 'production')) {
    try {
      init({
        dsn, environment, release, defaultIntegrations: false, sendClientReports: false,
        dataCollection: {
          userInfo: false, cookies: false, httpHeaders: false, httpBodies: [], urlQueryParams: false,
          stackFrameVariables: false, frameContextLines: 0,
        },
        integrations: [globalHandlersIntegration()], maxBreadcrumbs: 0,
        beforeSend(event) {
          const safe = filterBrowserEvent(event, { origin, environment, release });
          const key = safe.fingerprint?.join('|') ?? '';
          const now = Date.now();
          if (now - (previous.get(key) ?? 0) < 60_000) return null;
          previous.delete(key);
          previous.set(key, now);
          const oldest = previous.keys().next();
          if (previous.size > 100 && !oldest.done) previous.delete(oldest.value);
          return safe;
        },
      });
      enabled = true;
    } catch { /* Monitoring availability must never block startup. */ }
  }
}

export function reportBrowserFailure(code: BrowserErrorCode, error?: unknown) {
  if (!enabled) return;
  try { captureException(error instanceof Error ? error : new Error(code), { tags: { failure: code } }); }
  catch { /* The user still receives the app's ordinary recovery path. */ }
}
