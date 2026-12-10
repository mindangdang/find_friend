import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { idSchema, timeSchema } from '@/infrastructure/supabase/contracts';
import { rpcOutput } from '@/infrastructure/supabase/rpc';
import { useApp } from '@/lib/api';
import { depositStatusSchema, meetingStatusSchema, participantSchema } from './contract';

const entry = z.object({ id: idSchema, title: z.string(), startsAt: timeSchema.nullable() });
const facts = z.object({
  programs: z.array(z.object({ id: idSchema, ended: z.boolean(), attended: z.boolean(), payment: z.enum(['NONE', 'COLLECTED', 'REFUND_PENDING', 'REFUNDED']) })),
  legacy: z.array(entry.extend({
    status: meetingStatusSchema, state: participantSchema.shape.state, ended: z.boolean(), deposit: depositStatusSchema.nullable(),
  })),
  appointments: z.array(entry.extend({
    proposal: idSchema, kind: z.enum(['group', 'direct']),
    status: z.enum(['PROPOSED', 'CONSENT_PENDING', 'CONFIRMED', 'COMPLETED', 'CANCELLED', 'EXPIRED', 'INVALIDATED']),
    state: z.enum(['INVITED', 'JOINED', 'WITHDRAWN']), attended: z.boolean(),
    canCheckIn: z.boolean(), canDeposit: z.boolean(), deposit: z.string().nullable(),
  })),
});

export function useMyActivityFacts() {
  const uid = useApp((state) => state.uid);
  return useQuery({
    queryKey: [uid, 'my_activity_facts'], enabled: Boolean(uid), refetchInterval: 15000,
    queryFn: () => rpcOutput('my_activity_facts', 'list', {}, facts),
  });
}
