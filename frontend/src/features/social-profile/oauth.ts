import { Platform } from 'react-native';
import { supabase } from '@/lib/api';
import { pilotOrigin } from '@/lib/config';
import { reportBrowserFailure } from '@/lib/monitoring';

const providers = ['kakao', 'google', 'apple'] as const;
export type OAuthProvider = typeof providers[number];
export const oauthLabels: Record<OAuthProvider, string> = { kakao: '카카오', google: 'Google', apple: 'Apple' };
const configuredProviders: string = process.env.EXPO_PUBLIC_OAUTH_PROVIDERS ?? '';
export const oauthProviders = providers.filter((value) => configuredProviders.split(',').map((entry) => entry.trim()).includes(value));
const flowKey = 'find-friend.oauth-flow';
const destinationKey = 'find-friend.signup-destination';
const returnFields = ['experience', 'market', 'source', 'region', 'activity', 'slot', 'socialingInvite', 'socialingStart'] as const;
type ReturnParams = Partial<Record<typeof returnFields[number], string>>;

function allowlistedWindow() {
  return Platform.OS === 'web' && typeof window !== 'undefined' && pilotOrigin !== null && window.location.origin === pilotOrigin;
}
export function oauthAvailable() {
  return allowlistedWindow() && oauthProviders.length > 0;
}
function safeDestination(params: ReturnParams) {
  return Object.fromEntries(returnFields.flatMap((field) => {
    const value = params[field];
    return typeof value === 'string' && value.length > 0 && value.length <= 100 && !/[\x00-\x1f\x7f]/.test(value)
      ? [[field, value]] : [];
  })) as ReturnParams;
}

export function resumeDestination(uid: string | null): ReturnParams {
  if (!uid || !allowlistedWindow()) return {};
  try {
    const data = JSON.parse(window.sessionStorage.getItem(destinationKey) ?? 'null');
    if (data?.uid === uid && data.expiresAt > Date.now()) return safeDestination(data.params);
  } catch { /* A new signup can continue without a previous activity. */ }
  return {};
}

export function externalBrowserNeeded() {
  return allowlistedWindow() && /KAKAOTALK|Instagram|FB_IAB|FBAN|FBAV|NAVER\(/i.test(window.navigator.userAgent);
}

type OAuthResult = { params: ReturnParams; failed?: boolean };

export async function startOAuth(provider: OAuthProvider, params: ReturnParams = {}) {
  if (!oauthAvailable() || !oauthProviders.includes(provider)) throw new Error('이 로그인 수단을 사용할 수 없어요.');
  if (externalBrowserNeeded()) throw new Error('Safari 또는 Chrome에서 이 주소를 열고 다시 시도해 주세요.');
  const redirectTo = pilotOrigin + '/auth-callback';
  window.sessionStorage.setItem(flowKey, JSON.stringify({ params: safeDestination(params), expiresAt: Date.now() + 15 * 60_000 }));
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider,
    options: { redirectTo, skipBrowserRedirect: true, ...(provider === 'google'
      ? { queryParams: { prompt: 'select_account' } } : {}) },
  });
  if (error || !data.url) {
    if (!error?.status || error.status >= 500) reportBrowserFailure('oauth_gateway');
    window.sessionStorage.removeItem(flowKey);
    throw new Error('로그인을 시작하지 못했어요.');
  }
  window.location.assign(data.url);
}

export async function finishOAuth(): Promise<OAuthResult> {
  if (!allowlistedWindow() || window.location.pathname !== '/auth-callback') throw new Error('로그인 주소를 확인해 주세요.');
  const query = new URLSearchParams(window.location.search);
  window.history.replaceState(window.history.state, '', '/auth-callback');
  const saved = window.sessionStorage.getItem(flowKey);
  window.sessionStorage.removeItem(flowKey);
  const flow = JSON.parse(saved ?? 'null');
  const code = query.get('code');
  const failure = { params: safeDestination(flow?.params ?? {}), failed: true };
  if (query.has('error') || !code || code.length > 256 || !flow || flow.account || flow.expiresAt <= Date.now()) {
    return failure;
  }
  const { data, error } = await supabase.auth.exchangeCodeForSession(code);
  if (error || !data.user) {
    if (!error?.status || error.status >= 500) reportBrowserFailure('oauth_gateway');
    return failure;
  }
  const params = safeDestination(flow.params);
  window.sessionStorage.setItem(destinationKey, JSON.stringify({ uid: data.user.id, params, expiresAt: Date.now() + 24 * 60 * 60_000 }));
  return { params };
}
