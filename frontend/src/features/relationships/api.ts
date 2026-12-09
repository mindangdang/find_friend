import { useMutation, useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { idSchema, timeSchema, type RpcBody } from '@/infrastructure/supabase/contracts';
import { rpcOutput } from '@/infrastructure/supabase/rpc';
import { queryClient, useApp } from '@/lib/api';

const friends = z.array(z.object({
  id: idSchema, nickname: z.string(), lastMetAt: timeSchema, myInterest: z.boolean(), mutual: z.boolean(), canDiscover: z.boolean(),
  photo: z.string().nullable(), activities: z.array(z.string()),
  groups: z.array(z.object({ id: idSchema, name: z.string() })),
}));
export type VerifiedFriend = z.infer<typeof friends>[number];
const group = z.object({ groupId: idSchema.nullable(), myInterest: z.boolean() }).nullable();
export function useVerifiedFriends() {
  const uid = useApp((state) => state.uid);
  return useQuery({ queryKey: [uid, 'v7_relationship', 'list'], enabled: Boolean(uid), refetchInterval: 15000,
    queryFn: () => rpcOutput('v7_relationship', 'list', {}, friends) });
}
export function useMeetingGroup(id: string, enabled: boolean) {
  const uid = useApp((state) => state.uid);
  return useQuery({ queryKey: [uid, 'v7_relationship', 'group', id], enabled: Boolean(uid) && enabled,
    refetchInterval: 15000, queryFn: () => rpcOutput('v7_relationship', 'group', { id }, group) });
}
export function useRelationshipWrite() {
  const uid = useApp((state) => state.uid);
  return useMutation({
    mutationFn: async ({ action, body }: { action: 'interest' | 'group_interest'; body: RpcBody }) => action === 'interest'
      ? rpcOutput('v7_relationship', action, body, friends) : rpcOutput('v7_relationship', action, body, group),
    onSuccess: () => {
      for (const key of ['v7_relationship', 'groups']) void queryClient.invalidateQueries({ queryKey: [uid, key] });
    },
  });
}
