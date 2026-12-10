import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { publicSentryOrigin } from '../frontend/src/lib/monitoring-event.ts';

const require = createRequire(import.meta.url);
const frontend = fileURLToPath(new URL('../frontend/', import.meta.url));
const portOneCdn = 'https://cdn.portone.io';
const portOneCheckout = 'https://checkout-service.prod.iamport.co';
const portOneBridge = 'https://payment-bridge.prod.iamport.co';
const portOneGateway = 'https://tx-gateway-service.prod.iamport.co';

function httpsOrigin(name, value) {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && url.origin === value && !url.port
      && /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(url.hostname)
      && !/\.(localhost|local|internal)$/.test(url.hostname)) return value;
  } catch {
    // Configuration values can contain credentials. Report only the variable name.
  }
  throw new Error(`${name}에 경로나 포트가 없는 HTTPS 주소가 필요합니다.`);
}

function isPublishable(key) {
  if (/^sb_publishable_[a-zA-Z0-9_-]+$/.test(key ?? '')) return true;
  try {
    if (!/^[\w-]+\.[\w-]+\.[\w-]+$/.test(key ?? '')) return false;
    return JSON.parse(Buffer.from(key.split('.')[1], 'base64url').toString('utf8')).role === 'anon';
  } catch {
    return false;
  }
}

export function readBuildConfig(env) {
  const mode = env.EXPO_PUBLIC_DEPLOYMENT_ENV ?? 'production';
  if (mode !== 'staging' && mode !== 'production') {
    throw new Error('EXPO_PUBLIC_DEPLOYMENT_ENV은 staging 또는 production이어야 합니다.');
  }
  if (!isPublishable(env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY)) {
    throw new Error('EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY에 공개 키가 필요합니다.');
  }
  const pilot = httpsOrigin('EXPO_PUBLIC_PILOT_ORIGIN', env.EXPO_PUBLIC_PILOT_ORIGIN);
  const supabase = httpsOrigin('EXPO_PUBLIC_SUPABASE_URL', env.EXPO_PUBLIC_SUPABASE_URL);
  const providers = env.EXPO_PUBLIC_OAUTH_PROVIDERS ?? '';
  if (providers && providers.split(',').some((provider) => !['kakao', 'google', 'apple'].includes(provider))) {
    throw new Error('EXPO_PUBLIC_OAUTH_PROVIDERS에는 kakao,google,apple 중 설정을 마친 공급자를 쉼표로 입력해 주세요.');
  }
  if (env.EXPO_PUBLIC_OAUTH_LINKING && env.EXPO_PUBLIC_OAUTH_LINKING !== '0') {
    throw new Error('Supabase Auth의 수동 연결을 끄고 EXPO_PUBLIC_OAUTH_LINKING을 제거해 주세요.');
  }
  const sentryDsn = env.EXPO_PUBLIC_SENTRY_DSN ?? '';
  const sentryOrigin = publicSentryOrigin(sentryDsn);
  const release = env.EXPO_PUBLIC_RELEASE_SHA ?? '';
  if (sentryDsn && !sentryOrigin) throw new Error('EXPO_PUBLIC_SENTRY_DSN에 공개 Sentry SaaS DSN이 필요합니다.');
  if ((release || sentryOrigin) && !/^[0-9a-f]{40}$/.test(release)) {
    throw new Error('EXPO_PUBLIC_RELEASE_SHA에 40자리 Git SHA가 필요합니다.');
  }
  const support = env.EXPO_PUBLIC_PILOT_SUPPORT_URL ?? '';
  if (support) {
    try {
      const url = new URL(support);
      httpsOrigin('EXPO_PUBLIC_PILOT_SUPPORT_URL', url.origin);
      if (url.username || url.password) throw new Error();
    } catch { throw new Error('EXPO_PUBLIC_PILOT_SUPPORT_URL에 공개 HTTPS 지원 페이지가 필요합니다.'); }
  }
  return { mode, pilot, supabase, providers, support, sentryDsn, sentryOrigin, release };
}

export function pagesHeaders(config) {
  const { supabase, sentryOrigin } = config;
  const realtime = supabase.replace(/^https:/, 'wss:');
  const portOne = [portOneCheckout, portOneBridge, portOneGateway].join(' ');
  const csp = [
    "default-src 'self'",
    "base-uri 'none'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    `script-src 'self' ${portOneCdn}`,
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self' data:",
    `img-src 'self' data: blob: ${supabase}`,
    `connect-src 'self' blob: data: ${supabase} ${realtime} ${portOne}${sentryOrigin ? ` ${sentryOrigin}` : ''}`,
    `frame-src ${portOneCheckout} ${portOneBridge}`,
    `form-action 'self' ${portOneCheckout} ${portOneBridge}`,
    'upgrade-insecure-requests',
  ].join('; ');
  return [
    '/*',
    '  Strict-Transport-Security: max-age=31536000',
    '  X-Content-Type-Options: nosniff',
    '  X-Frame-Options: DENY',
    '  Referrer-Policy: no-referrer',
    '  Permissions-Policy: geolocation=(self), camera=(self), microphone=()',
    `  Content-Security-Policy: ${csp}`,
    '',
  ].join('\n');
}

export function buildPilotWeb(env = process.env, outputDir = join(frontend, 'dist')) {
  const config = readBuildConfig(env);
  const privateMaps = env.SENTRY_SOURCE_MAP_DIR ? resolve(env.SENTRY_SOURCE_MAP_DIR) : null;
  if (privateMaps) {
    const outside = relative(resolve(outputDir), privateMaps);
    if (!config.sentryOrigin || !outside.startsWith(`..${sep}`) || resolve(privateMaps) === resolve(frontend)) {
      throw new Error('SENTRY_SOURCE_MAP_DIR에 배포 폴더 밖의 별도 비공개 경로를 설정해 주세요.');
    }
  }
  // Pass only release public variables to Metro, even when called from a development shell.
  const buildEnv = Object.fromEntries(
    Object.entries(env).filter(([name]) => !name.startsWith('EXPO_PUBLIC_')),
  );
  const cli = require.resolve('expo/bin/cli');
  const result = spawnSync(process.execPath, [cli, 'export', '--platform', 'web', '--output-dir', outputDir,
    ...(privateMaps ? ['--source-maps'] : [])], {
    cwd: frontend,
    env: {
      ...buildEnv,
      EXPO_NO_DOTENV: '1',
      NODE_ENV: 'production',
      EXPO_PUBLIC_DEPLOYMENT_ENV: config.mode,
      EXPO_PUBLIC_PILOT_ORIGIN: config.pilot,
      EXPO_PUBLIC_SUPABASE_URL: config.supabase,
      EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
      EXPO_PUBLIC_OAUTH_PROVIDERS: config.providers,
      EXPO_PUBLIC_PILOT_SUPPORT_URL: config.support,
      EXPO_PUBLIC_SENTRY_DSN: config.sentryDsn,
      EXPO_PUBLIC_RELEASE_SHA: config.release,
    },
    stdio: 'inherit',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) return result.status ?? 1;
  if (!existsSync(join(outputDir, 'index.html')) || existsSync(join(outputDir, '404.html'))) {
    throw new Error('SPA 경로 처리를 위해 index.html과 최상위 404.html 유무를 확인해 주세요.');
  }
  if (privateMaps) {
    const bundle = join(outputDir, '_expo', 'static', 'js', 'web');
    const names = readdirSync(bundle).filter((name) => name.endsWith('.js.map'));
    if (!names.length) throw new Error('Sentry에 올릴 웹 소스맵을 찾지 못했습니다.');
    mkdirSync(privateMaps, { recursive: true, mode: 0o700 });
    for (const name of names) {
      const js = name.slice(0, -4);
      copyFileSync(join(bundle, js), join(privateMaps, js));
      renameSync(join(bundle, name), join(privateMaps, name));
    }
  }
  if (readdirSync(outputDir, { recursive: true }).some((name) => name.endsWith('.map'))) {
    throw new Error('배포 결과에 소스맵이 포함되어 있습니다.');
  }
  writeFileSync(join(outputDir, '_headers'), pagesHeaders(config));
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exitCode = buildPilotWeb();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
