import 'react-native-url-polyfill/auto';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient } from '@supabase/supabase-js';
import { AppState, Platform } from 'react-native';
import { QueryClient, useMutation, useQuery } from '@tanstack/react-query';
import { create } from 'zustand';
import type { Person } from './types';
import { apiKey, apiUrl, configured, mockMode } from './config';

export const supabase = createClient(apiUrl || 'http://127.0.0.1:54321', apiKey || 'unconfigured', {
  auth: { ...(Platform.OS !== 'web' ? { storage: AsyncStorage } : {}), persistSession: true, autoRefreshToken: true, detectSessionInUrl: Platform.OS === 'web' },
});

if (Platform.OS !== 'web') {
  AppState.addEventListener('change', (state) => {
    if (state === 'active') void supabase.auth.startAutoRefresh();
    else void supabase.auth.stopAutoRefresh();
  });
}

type AppStateData = { uid: string | null; ready: boolean; selected: Person[]; toggle: (person: Person) => void; clear: () => void };
export const useApp = create<AppStateData>((set) => ({
  uid: null, ready: false, selected: [],
  toggle: (person) => set(({ selected }) => ({
    selected: selected.some(({ id }) => id === person.id) ? selected.filter(({ id }) => id !== person.id) : selected.length < 5 ? [...selected, person] : selected,
  })),
  clear: () => set({ selected: [] }),
}));
export const queryClient = new QueryClient({ defaultOptions: { queries: { retry: 1, staleTime: 15000 } } });

export function observeSession() {
  if (!configured) {
    useApp.setState({ uid: null, ready: true });
    return () => undefined;
  }
  const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
    const uid = session?.user.id ?? null;
    if (uid !== useApp.getState().uid) {
      queryClient.clear();
      useApp.setState({ selected: [] });
    }
    useApp.setState({ uid, ready: true });
  });
  return () => subscription.unsubscribe();
}

export type Body = Record<string, unknown>;
export async function query<T>(action: string, body: Body = {}) {
  const { data, error } = await supabase.rpc('app_query', { action, body });
  if (error) throw new Error(error.code === 'P0001' ? error.message : '정보를 불러오지 못했어요. 연결 상태를 확인해 주세요.');
  return data as T;
}

export function useData<T>(action: string, body: Body = {}, enabled = true, interval?: number) {
  const uid = useApp((state) => state.uid);
  return useQuery<T, Error>({
    queryKey: [uid, action, body], queryFn: () => query<T>(action, body),
    enabled: Boolean(uid) && enabled, refetchInterval: interval,
  });
}

export async function command<T = { ok: boolean }>(action: string, body: Body = {}) {
  const { data, error } = await supabase.rpc('app_command', { action, body });
  if (error) throw new Error(error.code === 'P0001' ? error.message : '요청을 완료하지 못했어요. 입력 내용과 연결 상태를 확인해 주세요.');
  return data as T;
}

export function useCommand() {
  return useMutation({
    mutationFn: ({ action, body }: { action: string; body?: Body }) => command<{ id?: string; status?: string }>(action, body),
    onMutate: () => useApp.getState().uid,
    onSuccess: async (_result, { action }, uid) => {
      if (!uid || uid !== useApp.getState().uid) return;
      if (action === 'social_preferences') {
        useApp.getState().clear();
        await queryClient.invalidateQueries({ queryKey: [uid, 'self'] });
      }
      if (action === 'send_message') {
        await Promise.all(['chat', 'groups', 'group'].map((kind) => queryClient.invalidateQueries({ queryKey: [uid, kind] })));
        return;
      }
      await queryClient.invalidateQueries({ queryKey: [uid] });
    },
  });
}

export async function signInSeedAccount(slot: number) {
  if (!mockMode) throw new Error('개발 환경 전용 기능이에요.');
  const response = await fetch(apiUrl + '/functions/v1/dev-session', {
    method: 'POST', headers: { 'Content-Type': 'application/json', apikey: apiKey }, body: JSON.stringify({ slot }),
  });
  if (!response.ok) throw new Error('테스트 계정을 열지 못했어요. 로컬 Supabase를 확인해 주세요.');
  const { hash } = await response.json() as { hash: string };
  const { error } = await supabase.auth.verifyOtp({ token_hash: hash, type: 'magiclink' });
  if (error) throw new Error('테스트 계정에 로그인하지 못했어요.');
}

export async function createMockAccount() {
  if (!mockMode) throw new Error('개발 환경 전용 기능이에요.');
  const { error } = await supabase.auth.signInAnonymously();
  if (error) throw new Error('가입을 시작하지 못했어요. 잠시 후 다시 시도해 주세요.');
}
