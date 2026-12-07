import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { idSchema, timeSchema, type RpcBody } from '@/infrastructure/supabase/contracts';
import { rpcOutput } from '@/infrastructure/supabase/rpc';
import { useApp } from '@/lib/api';
import { storyCard, storyScope } from './contract';

const ownSchema = z.object({ now: timeSchema, story: storyCard.extend({ scope: storyScope, version: idSchema }).nullable(),
  savedScope: storyScope.nullish(), savedVersion: idSchema.nullish(), canPost: z.boolean(), v7Active: z.boolean().optional() });
const discoverySchema = z.array(z.object({ id: idSchema, nickname: z.string(), story: storyCard, canOpenProfile: z.boolean() }));
const photoSchema = z.string().max(350000).regex(/^[A-Za-z0-9+/]+={0,2}$/).nullable();

export function useOwnStory(enabled = true, v7 = false) {
  const uid = useApp((state) => state.uid);
  const cache = useQueryClient();
  const key = [uid, 'story_mine', v7];
  const result = useQuery({ queryKey: key, enabled: Boolean(uid) && enabled, refetchInterval: 30000,
    queryFn: () => rpcOutput('social_story', v7 ? 'get_v7' : 'get', {}, ownSchema) });
  const save = useMutation({
    gcTime: 0,
    mutationFn: ({ action, body }: { action: 'set' | 'clear'; body?: RpcBody }) =>
      rpcOutput('social_story', v7 ? `${action}_v7` : action, body ?? {}, ownSchema),
    onSuccess: (data) => {
      if (uid !== useApp.getState().uid) return;
      cache.setQueryData(key, data);
      void cache.invalidateQueries({ queryKey: [uid, 'story_mine', !v7] });
    },
  });
  return { result, save };
}

export function usePeerStory(id: string, v7 = false) {
  const uid = useApp((state) => state.uid);
  return useQuery({
    queryKey: [uid, 'story_peer', id, v7], enabled: Boolean(uid && id), refetchInterval: 15000, gcTime: 0,
    queryFn: () => rpcOutput('social_story', v7 ? 'view_v7' : 'view', { id }, storyCard.nullable()),
  });
}

export function useDiscoveryStories() {
  const uid = useApp((state) => state.uid);
  return useQuery({ queryKey: [uid, 'story_discovery'], enabled: Boolean(uid), gcTime: 0, refetchInterval: 15000,
    queryFn: () => rpcOutput('social_story', 'discover_v7', {}, discoverySchema) });
}

export function useStoryPhoto(id: string, storyId: string, version: string) {
  const uid = useApp((state) => state.uid);
  return useQuery({ queryKey: [uid, 'story_photo', id, storyId, version], enabled: Boolean(uid && id && storyId && version),
    gcTime: 0, refetchInterval: 15000,
    queryFn: () => rpcOutput('social_story', 'photo_v7', { id, storyId, version }, photoSchema) });
}

export function reportStory(id: string, storyId: string, category: string, v7 = false) {
  return rpcOutput('social_story', v7 ? 'report_v7' : 'report', { id, storyId, category }, z.object({ ok: z.literal(true) }));
}
