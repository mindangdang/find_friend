import { useMutation, useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { supabase, queryClient, useApp } from '@/lib/api';
import type { RpcBody } from '@/infrastructure/supabase/contracts';
import { rpcOutput } from '@/infrastructure/supabase/rpc';
import { districts, unitSchema } from './contract';

const pending = ['PENDING', 'ACCEPTED', 'WAITING'];
export const hasOpenSocialing = (state?: string) => state !== undefined && pending.includes(state);

export function useSocialingStatus(enabled: boolean) {
  const uid = useApp((state) => state.uid);
  return useQuery({
    queryKey: [uid, 'socialing'], enabled: Boolean(uid && enabled),
    queryFn: () => rpcOutput('socialing', 'status', {}, unitSchema.nullable()),
    refetchInterval: (query) => hasOpenSocialing(query.state.data?.state) ? 15_000 : false,
  });
}

export function useSocialingPeers(enabled: boolean) {
  const uid = useApp((state) => state.uid);
  return useQuery({
    queryKey: [uid, 'socialing-peers'], enabled: Boolean(uid && enabled),
    queryFn: () => rpcOutput('socialing', 'peers', {}, z.array(z.object({ id: z.uuid(), name: z.string() }))),
  });
}

export function useSocialingDistricts(enabled: boolean) {
  const uid = useApp((state) => state.uid);
  return useQuery({ queryKey: [uid, 'socialing-districts'], enabled: Boolean(uid && enabled),
    queryFn: () => rpcOutput('socialing', 'districts', {}, z.array(z.enum(districts))) });
}

export function useInvitePreview(token?: string) {
  return useQuery({
    queryKey: ['socialing-invite', token], enabled: Boolean(token), retry: false,
    queryFn: async () => {
      const result = await supabase.rpc('socialing_invite_preview', { invite: token ?? '' });
      if (result.error) throw new Error('초대장을 불러오지 못했어요.');
      return z.object({ activity: z.string(), minutes: z.number(), expiresAt: z.string() }).nullable().parse(result.data);
    },
  });
}

type Action = 'solo' | 'invite' | 'invite_peer' | 'accept_link' | 'accept_peer' | 'rotate_link' | 'confirm' | 'revise' | 'decline' | 'cancel';
export function useSocialingWrite() {
  const uid = useApp((state) => state.uid);
  return useMutation({
    mutationFn: ({ action, body }: { action: Action; body: RpcBody }) => rpcOutput('socialing', action, body, unitSchema),
    onSuccess: ({ token: _token, ...status }) => {
      if (uid && uid === useApp.getState().uid) queryClient.setQueryData([uid, 'socialing'], status);
    },
  });
}
