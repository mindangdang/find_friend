import { useMutation, useQuery } from '@tanstack/react-query';
import { useIsFocused } from 'expo-router';
import { z } from 'zod';
import { idSchema } from '@/infrastructure/supabase/contracts';
import { rpcOutput } from '@/infrastructure/supabase/rpc';
import { queryClient, useApp } from '@/lib/api';
import { paymentState, startDeposit } from '@/lib/pilot-payment';
import { captureLocation, ensureLocationAccess } from '@/lib/location';

const venue = z.object({ id: z.string(), label: z.string(), area: z.string(), address: z.string() });
const reviewDecision = z.enum(['REFUND', 'CONFIRMED_ATTENDANCE', 'REJECTED']);
const commitment = z.object({
  venue: z.string().nullable(), address: z.string().nullable(),
  status: z.enum(['CONSENT_PENDING', 'CONFIRMED', 'CANCELLED', 'COMPLETED', 'EXPIRED', 'INVALIDATED', 'PROPOSED']),
  startsAt: z.string(), deadline: z.string(), minimum: z.number(), funded: z.number(),
  amount: z.number(), mock: z.boolean(), version: z.number(), eligible: z.boolean(),
  canCancel: z.boolean(), canWithdraw: z.boolean(), canDeposit: z.boolean(), canCheckIn: z.boolean(), canDispute: z.boolean(),
  checkInOpens: z.string(), checkInCloses: z.string(),
  deposit: paymentState.nullable(), pointsEarned: z.number().nullish(),
  attendance: z.enum(['GPS', 'OPERATOR']).nullable(),
  review: z.union([reviewDecision, z.literal('OPEN')]).nullable(),
});

type Command = { action: 'deposit'; version: number; amount: number; agreed: boolean; mock: boolean }
  | { action: 'withdraw' | 'cancel' | 'checkin'; version: number }
  | { action: 'dispute'; version: number; reason: string };
export type FriendCommitment = z.infer<typeof commitment>;
export type FriendReviewDecision = z.infer<typeof reviewDecision>;

export function useFriendCommitment(id: string, enabled: boolean) {
  const uid = useApp((state) => state.uid);
  const focused = useIsFocused();
  return useQuery({
    queryKey: [uid, 'friend_commitment', 'status', id], enabled: Boolean(uid) && enabled && focused,
    refetchInterval: (query) => {
      const item = query.state.data;
      return focused && item && (item.status === 'CONSENT_PENDING' || item.status === 'CONFIRMED'
        || (item.deposit && ['PAYMENT_PENDING', 'PAYMENT_PROCESSING', 'CANCEL_PENDING', 'REFUND_PENDING', 'REFUND_PROCESSING'].includes(item.deposit))
        || item.review === 'OPEN') ? 10_000 : false;
    },
    queryFn: () => rpcOutput('friend_commitment', 'status', { id }, commitment.nullable()),
  });
}

export function useFriendVenues(room: string, enabled: boolean) {
  const uid = useApp((state) => state.uid);
  return useQuery({
    queryKey: [uid, 'friend_commitment', 'venues', room], enabled: Boolean(uid) && enabled,
    queryFn: () => rpcOutput('friend_commitment', 'venues', { room }, z.array(venue)),
  });
}

async function checkIn(id: string, version: number) {
  await ensureLocationAccess();
  const body = { id, version };
  const challenge = await rpcOutput('friend_commitment', 'challenge', body,
    z.union([z.object({ nonce: idSchema }), z.object({ status: z.literal('CHECKED_IN') })]));
  if ('nonce' in challenge) {
    const result = await rpcOutput('friend_commitment', 'checkin', { ...body, nonce: challenge.nonce, ...await captureLocation() },
      z.object({ status: z.enum(['RETRY', 'CHECKED_IN']), message: z.string().optional() }));
    if (result.status === 'RETRY') throw new Error(result.message ?? '위치를 다시 확인해 주세요.');
  }
  return rpcOutput('friend_commitment', 'status', { id }, commitment.nullable());
}

export function useFriendCommitmentWrite(id: string) {
  const uid = useApp((state) => state.uid);
  return useMutation({
    mutationFn: async (command: Command) => {
      if (command.action === 'checkin') return checkIn(id, command.version);
      if (command.action === 'deposit') {
        const { action, mock, ...body } = command;
        if (mock) return rpcOutput('friend_commitment', action, { id, ...body }, commitment.nullable());
        await startDeposit(id, body.version, body.agreed);
        return rpcOutput('friend_commitment', 'status', { id }, commitment.nullable());
      }
      const { action, ...body } = command;
      return rpcOutput('friend_commitment', action, { id, ...body }, commitment.nullable());
    },
    onSuccess: (data) => {
      if (!uid || uid !== useApp.getState().uid) return;
      queryClient.setQueryData([uid, 'friend_commitment', 'status', id], data);
      return Promise.all(['friend_activity', 'friend_group', 'friend_points', 'v7_relationship', 'v7_proposal'].map((key) =>
        queryClient.invalidateQueries({ queryKey: [uid, key] })));
    },
    onError: () => queryClient.invalidateQueries({ queryKey: [uid, 'friend_commitment', 'status', id] }),
  });
}

const reviewRow = z.object({
  activity: idSchema, person: idSchema, reviewReason: z.string().nullable(),
  requestedAt: z.string().nullable(), startsAt: z.string(), title: z.string(), name: z.string(), mock: z.boolean().default(true),
});

export function useFriendCommitmentReviews(enabled: boolean) {
  const uid = useApp((state) => state.uid);
  return useQuery({
    queryKey: [uid, 'friend_commitment', 'review_queue'], enabled: Boolean(uid) && enabled,
    queryFn: () => rpcOutput('friend_commitment', 'review_queue', {}, z.array(reviewRow)),
  });
}

export function useFriendCommitmentReviewWrite() {
  const uid = useApp((state) => state.uid);
  return useMutation({
    mutationFn: (body: { id: string; person: string; decision: FriendReviewDecision }) =>
      rpcOutput('friend_commitment', 'review', body, z.boolean()),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [uid, 'friend_commitment', 'review_queue'] }),
  });
}

const paymentReviewRow = z.object({
  id: idSchema, activity: idSchema, state: paymentState, amount: z.number(), startedAt: z.string(),
  reviewReason: z.string().nullable(),
});

export function usePaymentReviewQueue(enabled: boolean) {
  const uid = useApp((state) => state.uid);
  return useQuery({
    queryKey: [uid, 'friend_commitment', 'payment_queue'], enabled: Boolean(uid) && enabled,
    refetchInterval: 30_000,
    queryFn: () => rpcOutput('friend_commitment', 'payment_queue', {}, z.array(paymentReviewRow)),
  });
}

export function usePaymentReconciliation() {
  return useMutation({
    mutationFn: (id: string) => rpcOutput('friend_commitment', 'payment_reconcile', { id }, z.boolean()),
  });
}
