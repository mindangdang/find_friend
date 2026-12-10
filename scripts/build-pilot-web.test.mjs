import assert from 'node:assert/strict';
import test from 'node:test';
import { pagesHeaders, readBuildConfig } from './build-pilot-web.mjs';

const env = {
  EXPO_PUBLIC_PILOT_ORIGIN: 'https://app.example.invalid',
  EXPO_PUBLIC_SUPABASE_URL: 'https://project.example.invalid',
  EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fixture',
};

test('pilot export selects production by default and permits only HTTPS deployment origins', () => {
  assert.equal(readBuildConfig(env).mode, 'production');
  assert.equal(readBuildConfig({ ...env, EXPO_PUBLIC_DEPLOYMENT_ENV: 'staging' }).mode, 'staging');
  for (const origin of ['http://localhost:8081', 'https://app.example.invalid/', 'https://private.local', 'https://1.2.3.4']) {
    assert.throws(() => readBuildConfig({ ...env, EXPO_PUBLIC_PILOT_ORIGIN: origin }), /EXPO_PUBLIC_PILOT_ORIGIN/);
  }
  assert.throws(() => readBuildConfig({ ...env, EXPO_PUBLIC_DEPLOYMENT_ENV: 'local' }), /EXPO_PUBLIC_DEPLOYMENT_ENV/);
});

test('pilot export rejects server-only keys and unknown OAuth providers', () => {
  const jwt = (role) => 'fixture.' + Buffer.from(JSON.stringify({ role })).toString('base64url') + '.fixture';
  assert.doesNotThrow(() => readBuildConfig({ ...env, EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: jwt('anon') }));
  for (const key of ['sb_secret_fixture', jwt('service_role')]) {
    assert.throws(
      () => readBuildConfig({ ...env, EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: key }),
      (error) => error.message.includes('EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY') && !error.message.includes(key),
    );
  }
  assert.throws(() => readBuildConfig({ ...env, EXPO_PUBLIC_OAUTH_PROVIDERS: 'github' }), /EXPO_PUBLIC_OAUTH_PROVIDERS/);
  assert.throws(() => readBuildConfig({ ...env, EXPO_PUBLIC_OAUTH_LINKING: '1' }), /EXPO_PUBLIC_OAUTH_LINKING/);
  assert.throws(() => readBuildConfig({ ...env, EXPO_PUBLIC_PILOT_SUPPORT_URL: 'javascript:alert(1)' }), /EXPO_PUBLIC_PILOT_SUPPORT_URL/);
});

test('Pages headers allow Supabase realtime, browser location and approved SDK only', () => {
  const headers = pagesHeaders(readBuildConfig(env));
  assert.match(headers, /Permissions-Policy: geolocation=\(self\), camera=\(self\), microphone=\(\)/);
  assert.match(headers, /script-src 'self' https:\/\/cdn\.portone\.io/);
  assert.match(headers, /wss:\/\/project\.example\.invalid/);
  assert.match(headers, /frame-ancestors 'none'/);
  assert.doesNotMatch(headers, /unsafe-eval|localhost|127\.0\.0\.1|\*\.supabase\.co/);
});

test('Sentry is optional and adds only the approved HTTPS ingestion origin to CSP', () => {
  const EXPO_PUBLIC_SENTRY_DSN = 'https://' + '1'.repeat(32) + '@o123.ingest.us.sentry.io/456';
  assert.doesNotMatch(pagesHeaders(readBuildConfig(env)), /sentry\.io/);
  assert.throws(() => readBuildConfig({ ...env, EXPO_PUBLIC_SENTRY_DSN }), /EXPO_PUBLIC_RELEASE_SHA/);
  const EXPO_PUBLIC_RELEASE_SHA = 'a'.repeat(40);
  const headers = pagesHeaders(readBuildConfig({ ...env, EXPO_PUBLIC_SENTRY_DSN, EXPO_PUBLIC_RELEASE_SHA }));
  assert.match(headers, /connect-src [^;]*https:\/\/o123\.ingest\.us\.sentry\.io;/);
  assert.doesNotMatch(headers, /\*\.sentry|111111111/);
  assert.throws(() => readBuildConfig({ ...env, EXPO_PUBLIC_RELEASE_SHA, EXPO_PUBLIC_SENTRY_DSN:
    EXPO_PUBLIC_SENTRY_DSN.replace('sentry.io', 'sentry.io.example.invalid') }), /EXPO_PUBLIC_SENTRY_DSN/);
});
