import { useInfiniteQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { intentCard } from '@/features/meeting-intents/api';
import { idSchema } from '@/infrastructure/supabase/contracts';
import { rpcOutput } from '@/infrastructure/supabase/rpc';

const personSchema = z.object({
  id: idSchema, nickname: z.string(), age: z.int().min(19), region: z.string(), photo: z.string(),
  bio: z.string(), verified: z.literal(true), minutes: z.int().min(0).max(180).nullable(),
  interests: z.array(z.string()), commonInterests: z.array(z.string()),
  commonActivities: z.array(z.string()), intent: intentCard.nullable(),
});
const pageSchema = z.object({
  people: z.array(personSchema).max(24), nextOffset: z.int().nullable(), checkingRoutes: z.boolean(),
});
type Filters = {
  relationship: 'new' | 'met'; tag: string | null; activity?: string; available?: boolean;
  minutes: number; sameGender: boolean; intentActivity: string | null;
};

export function useDiscovery(uid: string, { relationship, ...filters }: Filters) {
  return useInfiniteQuery({
    queryKey: [uid, 'discovery_map', relationship, filters], initialPageParam: 0, refetchInterval: 30000,
    queryFn: ({ pageParam }) => rpcOutput('friend_discovery', relationship, { ...filters, offset: pageParam }, pageSchema),
    getNextPageParam: (last) => last.nextOffset ?? undefined,
  });
}
