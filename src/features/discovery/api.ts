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

export function useDiscovery(uid: string, tag: string | null) {
  return useInfiniteQuery({
    queryKey: [uid, 'discovery_map', tag], initialPageParam: 0,
    queryFn: ({ pageParam }) => rpcOutput('app_query', 'discovery_map', { offset: pageParam, tag }, pageSchema),
    getNextPageParam: (last) => last.nextOffset ?? undefined,
  });
}
