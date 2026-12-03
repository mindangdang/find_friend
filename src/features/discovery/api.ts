import { useInfiniteQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { idSchema } from '@/infrastructure/supabase/contracts';
import { rpcOutput } from '@/infrastructure/supabase/rpc';

const personSchema = z.object({
  id: idSchema, nickname: z.string(), age: z.int().min(19), region: z.string(), photo: z.string(),
  bio: z.string(), verified: z.literal(true), minutes: z.int().min(0).max(90),
  interests: z.array(z.string()), commonInterests: z.array(z.string()),
});
const pageSchema = z.object({
  people: z.array(personSchema).max(24), nextOffset: z.int().nullable(), checkingRoutes: z.boolean(),
});

export function useDiscovery(uid: string, tag: string | null, activity?: string, available = false) {
  return useInfiniteQuery({
    queryKey: [uid, 'discovery_map', tag, activity, available], initialPageParam: 0,
    queryFn: async ({ pageParam }) => {
      if (!activity && !available) return rpcOutput('app_query', 'discovery_map', { offset: pageParam, tag }, pageSchema);
      const people = activity
        ? await rpcOutput('experience_catalog', 'candidates', { id: activity, offset: pageParam }, z.array(personSchema).max(24))
        : await rpcOutput('group_experience_read', 'available_friends', {}, z.array(personSchema).max(24));
      return { people, nextOffset: activity && people.length === 24 && pageParam < 240 ? pageParam + 24 : null, checkingRoutes: false };
    },
    getNextPageParam: (last) => last.nextOffset ?? undefined,
  });
}
