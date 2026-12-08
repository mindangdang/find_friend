import { useMutation, useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import type { RpcBody } from '@/infrastructure/supabase/contracts';
import { rpcOutput } from '@/infrastructure/supabase/rpc';
import { queryClient, useApp } from '@/lib/api';
import { programId } from './contract';

export const partnerRoles = z.enum(['ADMIN', 'OPERATOR', 'INSTRUCTOR']);
export const partnerStatus = z.enum(['PENDING', 'NEEDS_CHANGES', 'APPROVED', 'SUSPENDED', 'REVOKED', 'ENDED']);
const partner = z.object({
  id: programId, kind: z.enum(['FACILITY', 'HOST']), status: partnerStatus, name: z.string(), region: z.string(),
  introduction: z.string(), reviewNote: z.string(), contact: z.string().nullable(),
  role: z.enum(['PLATFORM', ...partnerRoles.options]).nullable(),
  members: z.array(z.object({ id: programId, nickname: z.string(), role: partnerRoles })),
});
export type Partner = z.infer<typeof partner>;

export function usePartners(enabled = true) {
  const uid = useApp((state) => state.uid);
  return useQuery({
    queryKey: [uid, 'experience_partners'], enabled: Boolean(uid) && enabled,
    queryFn: () => rpcOutput('experience_partner', 'list', {}, z.array(partner)),
  });
}

export function usePartnerWrite() {
  const uid = useApp((state) => state.uid);
  return useMutation({
    mutationFn: ({ action, body }: { action: 'apply' | 'resubmit' | 'review' | 'profile' | 'member'; body: RpcBody }) =>
      rpcOutput('experience_partner', action, body, partner),
    onSuccess: async () => {
      await Promise.all(['experience_partners', 'experience_programs', 'v82_people', 'v82_program_summary'].map((key) =>
        queryClient.invalidateQueries({ queryKey: [uid, key] })));
    },
  });
}
