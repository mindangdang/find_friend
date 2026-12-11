import { useMutation, useQuery, QueryClient } from '@tanstack/react-query';
import { create } from 'zustand';
import { z } from 'zod';
import { supabase } from '@/infrastructure/supabase/client';
import { rpcOutput } from '@/infrastructure/supabase/rpc';
import { commandResponse, queryResponse, type AppCommand, type AppQuery, type AppQueryBody } from './app-contract';
import type { IntentSearch } from '@/features/meeting-intents/contract';
import type { Person } from './types';
import { apiKey, apiUrl, configured, mockMode } from './config';

export { supabase };

let searchSequence = 0;

type AppStateData = { uid: string | null; ready: boolean; selected: Person[]; intentSelection?: IntentSearch; intentDraft?: IntentSearch; searches: Record<string, IntentSearch>; saveSearch: (criteria: IntentSearch) => string; toggle: (person: Person) => void; clear: () => void };
export const useApp = create<AppStateData>((set) => ({
  uid: null, ready: false, selected: [], searches: {},
  saveSearch: (criteria) => {
    const id = (searchSequence += 1).toString();
    set(({ searches }) => ({ searches: { ...Object.fromEntries(Object.entries(searches).slice(-39)), [id]: criteria } }));
    return id;
  },
  toggle: (person) => set(({ selected }) => ({
    selected: selected.some(({ id }) => id === person.id) ? selected.filter(({ id }) => id !== person.id) : selected.length < 5 ? [...selected, person] : selected,
  })),
  clear: () => set({ selected: [], intentSelection: undefined, intentDraft: undefined, searches: {} }),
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
      useApp.getState().clear();
    }
    useApp.setState({ uid, ready: true });
  });
  return () => subscription.unsubscribe();
}

export function useData<Action extends AppQuery>(action: Action, body?: AppQueryBody<NoInfer<Action>>, enabled = true, interval?: number) {
  const uid = useApp((state) => state.uid);
  return useQuery({
    queryKey: [uid, action, body ?? {}], queryFn: () => rpcOutput('app_query', action, body ?? {}, queryResponse[action]),
    enabled: Boolean(uid) && enabled, refetchInterval: interval,
  });
}

export function command({ action, body = {} }: AppCommand) {
  return rpcOutput('app_command', action, body, commandResponse);
}

export function useCommand() {
  return useMutation({
    mutationFn: command,
    onMutate: () => useApp.getState().uid,
    onSuccess: async (_result, { action }, uid) => {
      if (!uid || uid !== useApp.getState().uid) return;
      if (action === 'block' || action === 'unblock') useApp.getState().clear();
      if (action === 'social_preferences') {
        useApp.setState({ selected: [], intentSelection: undefined });
        await queryClient.invalidateQueries({ queryKey: [uid, 'self'] });
      }
      if (action === 'send_message') {
        await Promise.all(['chat', 'groups', 'group', 'friend_points', 'friend_group', 'friend_group_conversation'].map((kind) => queryClient.invalidateQueries({ queryKey: [uid, kind] })));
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
  const { hash } = z.object({ hash: z.string().min(1) }).parse(await response.json());
  const { data, error } = await supabase.auth.verifyOtp({ token_hash: hash, type: 'magiclink' });
  if (error || !data.user) throw new Error('테스트 계정에 로그인하지 못했어요.');
  return data.user.id;
}

export async function createMockAccount() {
  if (!mockMode) throw new Error('개발 환경 전용 기능이에요.');
  const { data, error } = await supabase.auth.signInAnonymously();
  if (error || !data.user) throw new Error('가입을 시작하지 못했어요. 잠시 후 다시 시도해 주세요.');
  return data.user.id;
}
