import { useMutation, useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { programCard } from '@/features/experience-programs/contract';
import type { RpcBody } from '@/infrastructure/supabase/contracts';
import { rpcOutput } from '@/infrastructure/supabase/rpc';
import { queryClient, useApp } from '@/lib/api';

export const jointModes = ['PREFERRED', 'REQUIRED'] as const;
const request = z.object({
  id: z.uuid(), cohort: z.uuid(), title: z.string(), version: z.number(), price: z.number(),
  mode: z.enum(jointModes), incoming: z.boolean(), peer: z.string(), photo: z.string().nullable().default(null),
  venue: z.string().optional(), startsAt: z.string().nullable().optional(),
  state: z.enum(['PENDING', 'ACCEPTED', 'CONFIRMED', 'DECLINED', 'WITHDRAWN', 'UNAVAILABLE']),
});
const recommendation = z.object({ program: programCard, venue: z.string(), version: z.number(), reason: z.string(),
  recipientRegistered: z.boolean().default(false) });

export function useJointRecommendations(criteria: RpcBody, enabled: boolean) {
  const uid = useApp((state) => state.uid);
  return useQuery({
    queryKey: [uid, 'joint_experience', 'recommend', criteria], enabled: Boolean(uid) && enabled,
    queryFn: () => rpcOutput('joint_experience', 'recommend', criteria, z.array(recommendation)),
  });
}

export function useJointRequests() {
  const uid = useApp((state) => state.uid);
  return useQuery({
    queryKey: [uid, 'joint_experience', 'list'], enabled: Boolean(uid), refetchInterval: 15000,
    queryFn: () => rpcOutput('joint_experience', 'list', {}, z.array(request)),
  });
}

export function useJointWrite() {
  const uid = useApp((state) => state.uid);
  return useMutation({
    mutationFn: ({ action, body }: { action: 'request' | 'accept' | 'decline' | 'withdraw'; body: RpcBody }) =>
      rpcOutput('joint_experience', action, body, request),
    onSuccess: async () => {
      if (!uid || uid !== useApp.getState().uid) return;
      await Promise.all(['joint_experience', 'experience_programs', 'v82_program_summary', 'friend_points', 'friend_program'].map((key) =>
        queryClient.invalidateQueries({ queryKey: [uid, key] })));
    },
  });
}
