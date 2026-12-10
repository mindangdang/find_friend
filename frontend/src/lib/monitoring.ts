import type { BrowserErrorCode } from './monitoring-event';

export function reportBrowserFailure(_code: BrowserErrorCode, _error?: unknown) {
  // The pilot only deploys the web app. Native development does not send telemetry.
}
