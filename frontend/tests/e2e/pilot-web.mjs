import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, extname, join, sep } from 'node:path';
import { buildPilotWeb } from '../../../scripts/build-pilot-web.mjs';

const require = createRequire(import.meta.url);
assert.ok(process.env.PLAYWRIGHT_BIN, 'Run npm run test:e2e:pilot-web.');
const { chromium } = require(dirname(realpathSync(process.env.PLAYWRIGHT_BIN)));
const app = 'https://app.example.invalid';
const api = 'https://project.example.invalid';
const sentry = 'https://o123.ingest.us.sentry.io';
const sentryDsn = sentry.replace('https://', 'https://' + '1'.repeat(32) + '@') + '/456';
const release = 'b'.repeat(40);
const uid = '10000000-0000-4000-8000-000000000012';
const now = new Date().toISOString();
const self = {
  id: uid, now, active: true, status: 'ACTIVE', socialMode: 'I', acceptingInvites: true,
  terms: true, identity: true, face: true, age: 25, admin: false, notificationsEnabled: true,
  nickname: '브라우저 검증', photo: null, bio: null, region: null, gender: null, interests: [],
};
const mime = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.css': 'text/css',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp',
  '.woff2': 'font/woff2', '.ttf': 'font/ttf',
};

async function checkBrowser(output) {
  const headers = Object.fromEntries(readFileSync(join(output, '_headers'), 'utf8')
    .split('\n').filter((line) => line.startsWith('  ')).map((line) => {
      const [name, ...value] = line.trim().split(':');
      return [name, value.join(':').trim()];
    }));
  const browser = await chromium.launch({ channel: process.env.DONGNE_E2E_CHANNEL || 'chrome' });
  try {
    const context = await browser.newContext();
    const unexpected = [];
    const savedIntents = [];
    const telemetry = [];
    await context.routeWebSocket('wss://project.example.invalid/**', () => {});
    await context.route('**/*', async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin === app) {
        const asset = join(output, decodeURIComponent(url.pathname).replace(/^\//, ''));
        const file = asset.startsWith(output + sep) && extname(asset) && existsSync(asset)
          ? asset : join(output, 'index.html');
        return route.fulfill({ path: file, contentType: mime[extname(file)], headers });
      }
      if (url.origin === sentry) {
        telemetry.push(request.postData());
        return route.abort();
      }
      if (url.origin === api) {
        const cors = { 'access-control-allow-origin': app, 'access-control-allow-headers': '*' };
        if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
        const rpc = url.pathname.replace('/rest/v1/rpc/', '');
        const params = request.postDataJSON();
        if (rpc === 'app_query' && params.action === 'self') return route.fulfill({ json: self, headers: cors });
        if (rpc === 'pilot_access' && params.action === 'visit') return route.fulfill({ json: { ok: true }, headers: cors });
        if (rpc === 'experience_query' && params.action === 'catalog') return route.fulfill({ json: [], headers: cors });
        if (rpc === 'universal_intent') {
          if (params.action === 'save') savedIntents.push(params.body.input);
          return route.fulfill({ json: { now, intents: [] }, headers: cors });
        }
        if (rpc === 'intent_catalog') return route.fulfill({
          json: { categories: [], activities: [], presets: [] }, headers: cors,
        });
        if (rpc === 'situation_home') return route.fulfill({ json: {}, headers: cors });
      }
      unexpected.push(url.origin + url.pathname);
      return route.abort();
    });

    const page = await context.newPage();
    const browserErrors = [];
    await page.exposeFunction('recordPolicyViolation', (directive) => browserErrors.push(directive));
    await page.addInitScript(() => document.addEventListener('securitypolicyviolation', (event) => {
      void globalThis.recordPolicyViolation({
        directive: event.effectiveDirective, blocked: event.blockedURI,
        source: event.sourceFile, line: event.lineNumber, column: event.columnNumber,
      });
    }));
    page.on('pageerror', (error) => browserErrors.push(error.message));
    const visible = (locator) => locator.first().waitFor({ timeout: 15000 });

    await page.goto(app + '/experiences');
    await visible(page.getByRole('heading', { name: '같이 해보고 싶었던 일' }));
    await visible(page.getByRole('heading', { name: '참여할 수 있는 체험' }));
    await visible(page.getByText('현재 조건에서 모집 중인 체험이 없어요'));
    await visible(page.getByRole('link', { name: /로그인 또는 가입/ }));

    await page.goto(app + '/auth-callback?error=access_denied&error_description=denied');
    await page.waitForURL((url) => url.pathname === '/onboarding' && url.search === '?oauthError=1', { timeout: 15000 });
    await visible(page.getByText('로그인을 완료하지 못했어요. 같은 브라우저에서 다시 시작해 주세요.'));

    await page.goto(app + '/onboarding?accounts=1');
    await visible(page.getByRole('button', { name: '계속하기' }));
    await visible(page.getByRole('button', { name: '가입·신고·개인정보 문의' }));
    assert.equal(await page.getByText('지우로 시작하기').count(), 0);
    assert.equal(await page.getByText('테스트 계정으로 전환').count(), 0);
    await page.evaluate((id) => {
      const session = {
        access_token: 'fixture-access-token', refresh_token: 'fixture-refresh-token',
        expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id },
      };
      localStorage.setItem('sb-project-auth-token', JSON.stringify(session));
    }, uid);

    await page.goto(app + '/ai');
    await page.waitForURL((url) => url.pathname !== '/ai', { timeout: 15000 });
    await page.goto(app + '/activities');
    await visible(page.getByRole('tab', { name: '활동' }));
    assert.equal(await page.getByRole('link', { name: /Find Friend AI/ }).count(), 0);

    await page.goto(app + '/meeting-intent');
    await page.getByRole('button', { name: '만남 의사 추가', exact: true }).click({ timeout: 15000 });
    await page.getByRole('textbox', { name: '함께할 활동 검색' }).fill('퇴근 후 산책');
    await page.getByRole('button', { name: /퇴근 후 산책.*직접 추가/ }).click({ timeout: 15000 });
    await page.getByRole('textbox', { name: '만남 제목' }).fill('동네 산책');
    await visible(page.getByText('1/5개 선택'));
    assert.equal(await page.getByRole('button', { name: '문장으로 입력하기' }).count(), 0);
    await page.getByRole('button', { name: '만남 의사 공개' }).click({ timeout: 15000 });
    await visible(page.getByText('만남 의사 목록을 업데이트했어요.'));
    assert.deepEqual(savedIntents.map(({ title, activities }) => ({ title, activities })), [
      { title: '동네 산책', activities: [{ label: '퇴근 후 산책' }] },
    ]);
    assert.deepEqual(browserErrors, []);
    assert.deepEqual(unexpected, []);
    const sensitive = 'fixture-private-error-that-must-not-leave-the-browser';
    await page.evaluate((marker) => {
      for (let i = 0; i < 2; i++) setTimeout(() => { throw new Error(marker); }, 0);
    }, sensitive);
    await page.waitForTimeout(1200);
    const unhandled = telemetry.filter((envelope) => {
      const packet = envelope?.split('\n')[2];
      return packet && JSON.parse(packet).tags?.failure === 'unhandled';
    });
    assert.equal(unhandled.length, 1, 'one synthetic error is attempted even when Sentry is unavailable');
    assert.ok(!unhandled[0].includes(sensitive));
    assert.doesNotMatch(unhandled[0], /fixture-access-token|fixture-refresh-token|breadcrumbs/);
    const [, , packet] = unhandled[0].split('\n');
    const sent = JSON.parse(packet);
    assert.equal(sent.environment, 'production');
    assert.equal(sent.release, release);
    assert.equal(sent.tags.failure, 'unhandled');
    await page.goto(app + '/experiences');
    await visible(page.getByRole('heading', { name: '참여할 수 있는 체험' }));
    console.log('Production web: direct routes, public catalog, fixture account rejection, AI off, and manual intent verified.');
  } finally {
    await browser.close();
  }
}

const directory = mkdtempSync(join(tmpdir(), 'find-friend-pilot-web-'));
const output = join(directory, 'web');
const sourceMaps = join(directory, 'sentry');
try {
  const result = buildPilotWeb({
    ...process.env,
    EXPO_PUBLIC_DEPLOYMENT_ENV: 'production',
    EXPO_PUBLIC_PILOT_ORIGIN: app,
    EXPO_PUBLIC_SUPABASE_URL: api,
    EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fixture',
    EXPO_PUBLIC_OAUTH_PROVIDERS: '',
    EXPO_PUBLIC_SENTRY_DSN: sentryDsn,
    EXPO_PUBLIC_RELEASE_SHA: release,
    SENTRY_SOURCE_MAP_DIR: sourceMaps,
    EXPO_PUBLIC_PILOT_SUPPORT_URL: 'https://help.example.invalid/find-friend',
    EXPO_PUBLIC_DONGNE_DEV_AI_URL: 'http://127.0.0.1:28186',
    EXPO_PUBLIC_DONGNE_DEV_APP_MODE: 'mock',
  }, output);
  assert.equal(result, 0);
  assert.ok(readdirSync(sourceMaps).some((name) => name.endsWith('.js.map')));
  assert.ok(readdirSync(output, { recursive: true }).every((name) => !name.endsWith('.map')));
  await checkBrowser(output);
} finally {
  rmSync(directory, { recursive: true, force: true });
}
