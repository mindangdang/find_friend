import { useMutation, useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { idSchema, timeSchema, type RpcBody } from '@/infrastructure/supabase/contracts';
import { rpcOutput } from '@/infrastructure/supabase/rpc';
import { queryClient, useApp } from '@/lib/api';
import type { SearchCriteria } from '@/features/meeting-opportunities/api';

export const statusLabels = {
  PROPOSED: '참여 확인 중', CONSENT_PENDING: '최종 조건 확인 중', CONFIRMED: '확정',
  COMPLETED: '종료', CANCELLED: '취소', EXPIRED: '만료', INVALIDATED: '이용 불가',
} as const;

const proposal = z.object({
  id: idSchema, activity: z.string(), activityLabel: z.string(), purpose: z.string(),
  status: z.enum(Object.keys(statusLabels) as (keyof typeof statusLabels)[]),
  direct: z.boolean().default(false), peerName: z.string().nullable().optional(),
  myStatus: z.enum(['INVITED', 'JOINED', 'WITHDRAWN']).nullable(), host: z.boolean(), version: z.int(),
  now: timeSchema, startsAt: timeSchema, endsAt: timeSchema, expiresAt: timeSchema, area: z.string(),
  venueId: z.string().nullable(), venue: z.string().nullable(), address: z.string().nullable(), budget: z.int().nonnegative(),
  pilotDeposit: z.boolean().default(false), depositAmount: z.int().nonnegative().default(0), myDeposit: z.enum(['HELD', 'REFUNDED', 'UNDER_REVIEW']).nullable().default(null),
  minPeople: z.int(), maxPeople: z.int(), joined: z.int(),
  people: z.array(z.object({ id: idSchema, nickname: z.string() })),
  canJoin: z.boolean(), myConsent: z.boolean(), checkedIn: z.boolean(), verified: z.boolean(), canCheckIn: z.boolean(), canChat: z.boolean(),
});
const venue = z.object({ id: z.string(), label: z.string(), area: z.string(), address: z.string() });
const combination = z.object({ ids: z.array(idSchema), names: z.array(z.string()), venueId: z.string(), venue: z.string(),
  area: z.string(), startsAt: timeSchema, endsAt: timeSchema, minutes: z.int() });
const options = z.object({ venues: z.array(venue), open: z.array(proposal), combinations: z.array(combination), directDeposit: z.number().nullish(), depositAmount: z.int().nonnegative().default(0) });
const chat = z.array(z.object({ id: idSchema, name: z.string(), text: z.string(), sentAt: timeSchema }));

export type Proposal = z.infer<typeof proposal>;
export type Combination = z.infer<typeof combination>;
export type Venue = z.infer<typeof venue>;
export type ProposalAction = 'create' | 'edit' | 'accept' | 'join' | 'withdraw' | 'freeze' | 'mock_deposit' | 'consent' | 'cancel' | 'send';

export function useProposalOptions(criteria: SearchCriteria, enabled = true) {
  const uid = useApp((state) => state.uid);
  return useQuery({ queryKey: [uid, 'v7_proposal', 'search', criteria], enabled: Boolean(uid) && enabled,
    queryFn: () => rpcOutput('v7_proposal', 'search', criteria, options) });
}

export function useProposals(enabled = true) {
  const uid = useApp((state) => state.uid);
  return useQuery({ queryKey: [uid, 'v7_proposal', 'list'], enabled: Boolean(uid) && enabled, refetchInterval: 15000,
    queryFn: () => rpcOutput('v7_proposal', 'list', {}, z.array(proposal)) });
}

export function useProposal(id: string) {
  const uid = useApp((state) => state.uid);
  return useQuery({ queryKey: [uid, 'v7_proposal', 'detail', id], enabled: Boolean(uid) && idSchema.safeParse(id).success,
    refetchInterval: 8000, queryFn: () => rpcOutput('v7_proposal', 'detail', { id }, proposal.nullable()) });
}

export function useProposalChat(item: Proposal) {
  const uid = useApp((state) => state.uid);
  return useQuery({ queryKey: [uid, 'v7_proposal', 'chat', item.id, item.version], enabled: Boolean(uid) && item.canChat,
    refetchInterval: 10000, queryFn: () => rpcOutput('v7_proposal', 'chat', { id: item.id }, chat) });
}

export function useProposalWrite() {
  const uid = useApp((state) => state.uid);
  return useMutation({
    mutationFn: ({ action, body }: { action: ProposalAction; body: RpcBody }) => rpcOutput('v7_proposal', action, body, proposal),
    onSuccess: (data) => {
      queryClient.setQueryData([uid, 'v7_proposal', 'detail', data.id], data);
      void queryClient.invalidateQueries({ queryKey: [uid, 'v7_proposal'] });
    },
    onError: () => { void queryClient.invalidateQueries({ queryKey: [uid, 'v7_proposal'] }); },
  });
}

export async function checkInToProposal(item: Proposal, getLocation: () => Promise<RpcBody>) {
  const keys = { id: item.id, version: item.version };
  const { nonce } = await rpcOutput('v7_proposal', 'challenge', keys, z.object({ nonce: idSchema }));
  const result = await rpcOutput('v7_proposal', 'checkin', { ...keys, nonce, ...await getLocation() },
    z.object({ status: z.enum(['RETRY', 'CHECKED_IN']), message: z.string().optional() }));
  if (result.status === 'RETRY') throw new Error(result.message ?? '위치를 다시 확인해 주세요.');
  const uid = useApp.getState().uid;
  await Promise.all(['v7_proposal', 'v7_relationship'].map((key) => queryClient.invalidateQueries({ queryKey: [uid, key] })));
}
