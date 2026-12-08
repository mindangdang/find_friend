import { useMutation, useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { rpcOutput } from '@/infrastructure/supabase/rpc';
import type { RpcBody } from '@/infrastructure/supabase/contracts';
import { queryClient, useApp } from '@/lib/api';
import { configured } from '@/lib/config';
import { afterSession, dashboard, programCard, programDetail, programId, programMember } from './contract';

type Query = 'catalog' | 'detail' | 'mine' | 'after' | 'ops_list' | 'ops_detail';
export type ProgramCommand =
  | 'apply' | 'accept' | 'independent' | 'cancel' | 'preview' | 'before_choice' | 'after_choice' | 'self_attendance'
  | 'preference' | 'skip_preference' | 'feedback' | 'wish' | 'ops_create' | 'ops_update' | 'ops_session'
  | 'ops_publish' | 'ops_close' | 'ops_expire' | 'ops_cancel_cohort' | 'ops_complete' | 'ops_announce' | 'ops_offer'
  | 'ops_payment' | 'ops_refund' | 'ops_cancel_member' | 'ops_attend' | 'ops_unattend';

function useProgramQuery<Schema extends z.ZodType>(action: Query, schema: Schema, id?: string, enabled = true) {
  const uid = useApp((state) => state.uid);
  const ready = useApp((state) => state.ready);
  return useQuery({
    queryKey: [uid, 'experience_programs', action, id], enabled: ready && configured && enabled,
    refetchInterval: action === 'detail' ? 30_000 : false,
    staleTime: action === 'catalog' ? 30_000 : 0,
    queryFn: () => rpcOutput('experience_query', action, id ? { id } : {}, schema),
  });
}
export const useProgramCatalog = () => useProgramQuery('catalog', z.array(programCard));
export const useProgramDetails = (id: string) => useProgramQuery('detail', programDetail.nullable(), id, programId.safeParse(id).success);
export const useMyPrograms = (enabled = true) => useProgramQuery('mine', z.array(programMember), undefined, enabled);
export const useSessionPreferences = (id: string) => useProgramQuery('after', afterSession, id, programId.safeParse(id).success);
export const useProgramOperations = () => useProgramQuery('ops_list', z.array(programCard));
export const useOperationDetail = (id: string) => useProgramQuery('ops_detail', dashboard.nullable(), id, programId.safeParse(id).success);

export function useProgramCommand() {
  return useMutation({
    mutationFn: async ({ action, body }: { action: ProgramCommand; body: RpcBody }) => {
      return rpcOutput('experience_command', action, body,
        z.union([dashboard, programDetail, afterSession, z.boolean(), z.object({ mutual: z.boolean() })]));
    },
    onSuccess: async () => {
      const uid = useApp.getState().uid;
      await queryClient.invalidateQueries({ queryKey: [uid, 'experience_programs'] });
    },
  });
}
