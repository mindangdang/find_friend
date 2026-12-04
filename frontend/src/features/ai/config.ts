import { Platform } from 'react-native';
import { apiUrl, mockMode } from '@/lib/config';
import { resolveLocalAiOrigin } from './protocol';

export function getLocalAiOrigin() {
  if (!__DEV__ || Platform.OS !== 'web' || !mockMode) return null;
  const webOrigin = globalThis.location?.origin;
  if (!resolveLocalAiOrigin(apiUrl, webOrigin)) return null;
  return resolveLocalAiOrigin(process.env.EXPO_PUBLIC_DONGNE_DEV_AI_URL ?? process.env.EXPO_PUBLIC_AI_API_URL ?? 'http://127.0.0.1:8000', webOrigin);
}
