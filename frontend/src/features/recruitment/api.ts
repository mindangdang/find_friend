import { useInfiniteQuery, useMutation, useQuery } from '@tanstack/react-query';
import type { z } from 'zod';
import type { IntentSearch } from '@/features/meeting-intents/contract';
import { rpcOutput } from '@/infrastructure/supabase/rpc';
import { queryClient, supabase, useApp } from '@/lib/api';
import { mockMode } from '@/lib/config';
import { requests, responses } from './contract';

type Action = keyof typeof requests;
type Body<A extends Action> = z.input<(typeof requests)[A]>;
type Write = Exclude<Action, 'list' | 'detail' | 'manage' | 'mine' | 'summary'>;

function run<A extends Action>(action: A, body: Body<NoInfer<A>>): Promise<z.output<(typeof responses)[A]>> {
  const request = requests[action].safeParse(body);
  if (!request.success) throw new Error('입력 내용을 확인하고 다시 시도해 주세요.');
  const response = responses[action] as unknown as z.ZodType<z.output<(typeof responses)[A]>>;
  return rpcOutput('group_recruitment', action, request.data, response);
}

export function useRecruitmentList(criteria: IntentSearch | undefined, enabled: boolean) {
  const uid = useApp((state) => state.uid);
  return useInfiniteQuery({
    queryKey: [uid, 'group_recruitment', 'list', criteria],
    enabled: Boolean(uid) && enabled, initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => run('list', { criteria, cursor: pageParam, limit: 12 }),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
}

export function useRecruitment<A extends 'detail' | 'mine' | 'manage' | 'summary'>(action: A, body: Body<NoInfer<A>>, enabled = true) {
  const uid = useApp((state) => state.uid);
  return useQuery({
    queryKey: [uid, 'group_recruitment', action, body], enabled: Boolean(uid) && enabled,
    queryFn: () => run(action, body), refetchInterval: 60000,
  });
}

export function useRecruitmentWrite<A extends Write>(action: A) {
  const uid = useApp((state) => state.uid);
  return useMutation({
    mutationFn: async (body: Body<A>) => {
      const result = await run(action, body);
      if (action === 'refresh' && 'state' in result && result.state === 'checking' && !mockMode) {
        await supabase.functions.invoke('transit-refresh');
      }
      return result;
    },
    onSettled: async () => {
      if (!uid || useApp.getState().uid !== uid) return;
      await Promise.all(['group_recruitment', 'groups', 'group', 'invites', 'notifications'].map((key) =>
        queryClient.invalidateQueries({ queryKey: [uid, key] })));
    },
  });
}
