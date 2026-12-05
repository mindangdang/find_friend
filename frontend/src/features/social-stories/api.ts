import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { idSchema, timeSchema, type RpcBody } from '@/infrastructure/supabase/contracts';
import { rpcOutput } from '@/infrastructure/supabase/rpc';
import { useApp } from '@/lib/api';
import { storyCard, storyScope } from './contract';

const ownSchema = z.object({ now: timeSchema, story: storyCard.extend({ scope: storyScope, version: idSchema }).nullable(),
  savedScope: storyScope.nullish(), canPost: z.boolean() });

export function useOwnStory(enabled = true) {
  const uid = useApp((state) => state.uid);
  const cache = useQueryClient();
  const key = [uid, 'story_mine'];
  const result = useQuery({ queryKey: key, enabled: Boolean(uid) && enabled, refetchInterval: 30000,
    queryFn: () => rpcOutput('social_story', 'get', {}, ownSchema) });
  const save = useMutation({
    mutationFn: ({ action, body }: { action: 'set' | 'clear'; body?: RpcBody }) => rpcOutput('social_story', action, body ?? {}, ownSchema),
    onSuccess: (data) => { if (uid === useApp.getState().uid) cache.setQueryData(key, data); },
  });
  return { result, save };
}

export function usePeerStory(id: string) {
  const uid = useApp((state) => state.uid);
  return useQuery({
    queryKey: [uid, 'story_peer', id], enabled: Boolean(uid && id), refetchInterval: 15000,
    queryFn: () => rpcOutput('social_story', 'view', { id }, storyCard.nullable()),
  });
}

export function reportStory(id: string, storyId: string, category: string) {
  return rpcOutput('social_story', 'report', { id, storyId, category }, z.object({ ok: z.literal(true) }));
}
