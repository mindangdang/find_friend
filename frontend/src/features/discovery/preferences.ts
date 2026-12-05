import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { rpcOutput } from '@/infrastructure/supabase/rpc';
import { useApp } from '@/lib/api';
import { routeState } from './route-contract';

const preferencesSchema = z.object({ ageTolerance: z.int().min(0).max(10), maxTravelMinutes: z.int().min(1).max(180) });
export type DiscoveryPreferences = z.infer<typeof preferencesSchema>;
export const defaultPreferences: DiscoveryPreferences = { ageTolerance: 3, maxTravelMinutes: 90 };
export function refreshInvite(groupId: string) {
  return rpcOutput('invite_readiness', 'refresh', { groupId }, z.object({ state: routeState }));
}

export function useDiscoveryPreferences() {
  const uid = useApp((state) => state.uid);
  const cache = useQueryClient();
  const key = [uid, 'discovery_preferences'];
  const result = useQuery({ queryKey: key, enabled: Boolean(uid), queryFn: () => rpcOutput('discovery_preferences', 'get', {}, preferencesSchema) });
  const save = useMutation({
    mutationFn: (next: DiscoveryPreferences) => rpcOutput('discovery_preferences', 'set', next, preferencesSchema),
    onSuccess: async (data) => {
      if (uid !== useApp.getState().uid) return;
      cache.setQueryData(key, data);
      useApp.getState().clear();
      await cache.invalidateQueries({ predicate: ({ queryKey }) => queryKey[0] === uid &&
        ['discovery_map', 'group_candidates', 'profile', 'social_profile', 'invites'].includes(String(queryKey[1])) });
    },
  });
  return { result, save };
}
