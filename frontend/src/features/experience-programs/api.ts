import { useMutation, useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { supabase } from '@/infrastructure/supabase/client';
import { rpcOutput } from '@/infrastructure/supabase/rpc';
import type { RpcBody } from '@/infrastructure/supabase/contracts';
import { queryClient, useApp } from '@/lib/api';
import { configured } from '@/lib/config';
import { afterSession, dashboard, programCard, programDetail, programId, programMember, programSummary } from './contract';

type Query = 'catalog' | 'detail' | 'mine' | 'after' | 'ops_list' | 'ops_detail';
export type ProgramCommand =
  | 'apply' | 'accept' | 'independent' | 'cancel' | 'preview' | 'before_choice' | 'after_choice' | 'self_attendance'
  | 'preference' | 'skip_preference' | 'feedback' | 'wish' | 'ops_create' | 'ops_repeat' | 'ops_update' | 'ops_session'
  | 'ops_publish' | 'ops_close' | 'ops_expire' | 'ops_cancel_cohort' | 'ops_complete' | 'ops_announce' | 'ops_offer'
  | 'ops_invite' | 'ops_approve' | 'ops_reject' | 'ops_payment' | 'ops_refund' | 'ops_cancel_member' | 'ops_attend' | 'ops_unattend';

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

const savedProgramsKey = 'saved_experiences';
export function useSavedPrograms(enabled: boolean) {
  const uid = useApp((state) => state.uid);
  return useQuery({
    queryKey: [uid, savedProgramsKey], enabled: configured && Boolean(uid) && enabled,
    queryFn: () => rpcOutput('experience_follow', 'mine', {}, z.array(programCard.extend({ notify: z.boolean() }))),
  });
}

export function useSaveProgram() {
  const uid = useApp((state) => state.uid);
  return useMutation({
    mutationFn: ({ id, action, notify }: { id: string; action: 'save' | 'remove'; notify?: boolean }) =>
      rpcOutput('experience_follow', action, { id, notify }, z.boolean()),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [uid, savedProgramsKey] }),
  });
}

export function useProgramSummary(id: string, enabled: boolean) {
  const uid = useApp((state) => state.uid);
  return useQuery({
    queryKey: [uid, 'v82_program_summary', id], enabled: configured && enabled && programId.safeParse(id).success,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('experience_summary', { cohort_id: id });
      if (error) throw new Error('참가 현황을 불러오지 못했어요.');
      return programSummary.nullable().parse(data);
    },
  });
}

export function useProgramCommand() {
  const uid = useApp((state) => state.uid);
  return useMutation({
    mutationFn: async ({ action, body }: { action: ProgramCommand; body: RpcBody }) => {
      if (action === 'ops_repeat') return rpcOutput('experience_follow', 'repeat', body, dashboard);
      return rpcOutput('experience_command', action, body,
        z.union([dashboard, programDetail, afterSession, z.boolean(), z.object({ mutual: z.boolean() })]));
    },
    onSuccess: async () => {
      if (!uid || uid !== useApp.getState().uid) return;
      await Promise.all(['experience_programs', 'v82_people', 'v82_program_summary', 'activity_connections', 'activity_card_facts', 'friend_program'].map((key) =>
        queryClient.invalidateQueries({ queryKey: [uid, key] })));
    },
  });
}
