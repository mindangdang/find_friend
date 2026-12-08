import { useMutation, useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import type { RpcBody } from '@/infrastructure/supabase/contracts';
import { rpcOutput } from '@/infrastructure/supabase/rpc';
import { queryClient, useApp } from '@/lib/api';

export const businessEvents = ['NEW', 'EXISTING', 'REGISTERED', 'REFUNDED', 'RENEWED',
  'FEE_CONFIRMED', 'FEE_RECEIVED', 'FEE_RETURNED', 'VOID'] as const;
const record = z.object({
  id: z.uuid(), cohort: z.uuid(), nickname: z.string(), title: z.string(), source: z.enum(['PROGRAM', 'REFERRAL', 'OTHER']), firstApplication: z.string(),
  attended: z.boolean(), fixture: z.boolean(), customer: z.enum(['NEW', 'EXISTING']).nullable(), gross: z.number(),
  refunds: z.number(), renewals: z.number(), confirmed: z.boolean(), due: z.number().nullable(), receipts: z.number(), void: z.boolean(),
  history: z.array(z.object({ event: z.enum(['REPORTED', ...businessEvents]), amount: z.number().nullable(), at: z.string(), evidence: z.string() })),
});
const report = z.object({
  basisPoints: z.number().nullable(),
  summary: z.object({ reported: z.number(), acquired: z.number(), attended: z.number(), registered: z.number(), gross: z.number(), refunded: z.number(),
    confirmedFee: z.number(), receivedFee: z.number(), renewals: z.number() }),
  records: z.array(record),
});
export type BusinessRecord = z.infer<typeof record>;

export function useBusinessReport(partner: string) {
  const uid = useApp((state) => state.uid);
  return useQuery({
    queryKey: [uid, 'partner_business', partner], enabled: Boolean(uid && partner),
    queryFn: () => rpcOutput('partner_business', 'list', { partner }, report),
  });
}

export function useBusinessWrite(partner: string) {
  const uid = useApp((state) => state.uid);
  return useMutation({
    mutationFn: ({ action, body }: { action: 'terms' | 'report' | 'record'; body: RpcBody }) =>
      rpcOutput('partner_business', action, { ...body, partner }, z.literal(true)),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [uid, 'partner_business', partner] }),
  });
}
