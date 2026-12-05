import { useMutation, useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { intentTimezone } from '@/features/meeting-intents/contract';
import { rpcOutput } from '@/infrastructure/supabase/rpc';
import { queryClient, useApp } from '@/lib/api';
import type { SocialMode } from '@/lib/types';
import { situationHome, type SituationCard } from './contract';

const result = z.object({ ok: z.literal(true) });
type Target = Pick<SituationCard, 'id' | 'kind'>;
type SituationWrite = { action: 'favorite'; target: Target; favorite: boolean } | { action: 'clear_recent' };
export type TrackSource = 'impression' | 'representative' | 'recommended' | 'favorite' | 'frequent' | 'recent' | 'search' | 'picker' | 'friend_search';

export function useSituations(uid: string, mode: SocialMode | null) {
  const timezone = intentTimezone();
  return useQuery({
    queryKey: [uid, 'situation_home', mode, timezone], staleTime: 15000, refetchInterval: 60000,
    queryFn: () => rpcOutput('situation_home', 'list', { timezone }, situationHome),
  });
}

export function useSituationWrite(uid: string) {
  return useMutation({
    mutationFn: (request: SituationWrite) => rpcOutput('situation_home', request.action, request.action === 'favorite'
      ? { ...request.target, favorite: request.favorite, timezone: intentTimezone() } : {}, result),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: [uid, 'situation_home'] });
    },
  });
}

/** Only catalog IDs and a fixed source leave the device. Custom search input never does. */
export function recordSituation(uid: string, source: TrackSource, target?: Target) {
  if (uid !== useApp.getState().uid) return;
  void rpcOutput('situation_home', 'record', { source, id: target?.id, kind: target?.kind, timezone: intentTimezone() }, result)
    .then(() => {
      if (target && source !== 'impression' && source !== 'friend_search' && uid === useApp.getState().uid) {
        return queryClient.invalidateQueries({ queryKey: [uid, 'situation_home'] });
      }
    }).catch(() => {});
}
