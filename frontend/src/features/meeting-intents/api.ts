import { useMutation, useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { idSchema, timeSchema, type RpcBody } from '@/infrastructure/supabase/contracts';
import { rpcOutput } from '@/infrastructure/supabase/rpc';
import { queryClient } from '@/lib/api';
import { catalogSchema, intentList } from './contract';

export const activityLabels = {
  meet: '가볍게 만나기', food: '밥 먹기', coffee: '커피', fitness: '운동', run: '러닝',
  pc: 'PC방', walk: '산책', movie: '영화', study: '스터디', popup: '전시·팝업', other: '기타 활동',
} as const;

export const intentScope = z.enum(['new', 'met', 'all']);
export const intentCard = z.object({
  storyId: idSchema.optional(), intensity: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  activity: z.enum(['meet', 'food', 'coffee', 'fitness', 'run', 'pc', 'walk', 'movie', 'study', 'popup', 'other']), title: z.string().optional(), startsAt: timeSchema, endsAt: timeSchema,
});
export const intentState = z.object({ now: timeSchema, intent: intentCard.extend({ scope: intentScope }).nullable() });
export type IntentCard = z.infer<typeof intentCard>;

export const intentLabels = ['공개 안 함', '시간 맞으면 만나요', '가까운 시일 내에 만나요', '지금도 만날 수 있어요'] as const;

export function useIntent(uid?: string) {
  return useQuery({
    queryKey: [uid, 'meeting_intent'], enabled: Boolean(uid), refetchInterval: 30000,
    queryFn: () => rpcOutput('meeting_intent', 'get', {}, intentState),
  });
}

export function useSaveIntent(uid: string) {
  return useMutation({
    mutationFn: ({ action, body }: { action: 'set' | 'clear'; body: RpcBody }) => rpcOutput('meeting_intent', action, body, intentState),
    onSuccess: (data) => {
      queryClient.setQueryData([uid, 'meeting_intent'], data);
      void queryClient.invalidateQueries({ queryKey: [uid, 'discovery_map'] });
      void queryClient.invalidateQueries({ queryKey: [uid, 'lightning'] });
    },
  });
}

export function useIntentCatalog(uid?: string) {
  return useQuery({ queryKey: [uid, 'intent_catalog'], enabled: Boolean(uid), staleTime: 30000,
    queryFn: () => rpcOutput('intent_catalog', 'list', {}, catalogSchema) });
}

export function useUniversalIntents(uid?: string) {
  return useQuery({ queryKey: [uid, 'universal_intent'], enabled: Boolean(uid), refetchInterval: 30000,
    queryFn: () => rpcOutput('universal_intent', 'list', {}, intentList) });
}

export function useUniversalIntentWrite(uid: string) {
  return useMutation({
    mutationFn: ({ action, body }: { action: 'save' | 'pause' | 'reactivate' | 'delete'; body: RpcBody }) =>
      rpcOutput('universal_intent', action, body, intentList),
    onSuccess: (data) => {
      queryClient.setQueryData([uid, 'universal_intent'], data);
      for (const key of ['intent_catalog', 'situation_home', 'discovery_map', 'profile', 'lightning']) {
        void queryClient.invalidateQueries({ queryKey: [uid, key] });
      }
    },
  });
}
