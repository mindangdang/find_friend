import { useInfiniteQuery, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { useEffect } from 'react';
import { z } from 'zod';
import { storyCard } from '@/features/social-stories/contract';
import { intentCard } from '@/features/meeting-intents/api';
import { publicIntent, type IntentSearch } from '@/features/meeting-intents/contract';
import { personCard } from '@/lib/app-contract';
import { timeSchema } from '@/infrastructure/supabase/contracts';
import { rpcOutput } from '@/infrastructure/supabase/rpc';
import { supabase } from '@/infrastructure/supabase/client';

const personSchema = personCard.extend({
  commonActivities: z.array(z.string()), intents: z.array(publicIntent).optional(), intent: intentCard.nullable(), story: storyCard.nullable().optional(),
});
const pageSchema = z.object({
  now: timeSchema, people: z.array(personSchema).max(24), nextOffset: z.int().nullable(), checkingRoutes: z.boolean(),
});
type Page = z.infer<typeof pageSchema> & { receivedAt: number };

type Filters = {
  relationship: 'new' | 'met'; tag: string | null; activity?: string; available?: boolean;
  minutes: number; sameGender: boolean; intentActivity: string | null; intent?: IntentSearch;
};

let subscriptionNumber = 0;

export function useDiscoveryRevisions(uid: string | null, active: boolean | undefined) {
  const cache = useQueryClient();
  useEffect(() => {
    if (!uid || !active) return;
    const key = [uid, 'discovery_map'];
    const refresh = () => {
      void cache.cancelQueries({ queryKey: key }).then(() => {
        cache.setQueriesData<InfiniteData<Page>>({ queryKey: key }, (previous) => previous && ({
          ...previous, pages: previous.pages.map((page) => ({
            ...page, people: page.people.map((person) => ({ ...person, intent: null, intents: [], story: null })),
          })),
        }));
        void cache.invalidateQueries({ queryKey: key });
        for (const action of ['profile', 'social_profile', 'social_wishlist', 'story_peer', 'invites']) {
          void cache.invalidateQueries({ queryKey: [uid, action] });
        }
        for (const action of ['v7_discovery', 'v7_proposal', 'v7_relationship']) {
          void cache.resetQueries({ queryKey: [uid, action] });
        }
      });
    };
    // A previous channel can still be disconnecting after an account change.
    const channel = supabase.channel(`discovery:${uid}:${++subscriptionNumber}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'discovery_revisions', filter: `viewer=eq.${uid}` }, refresh)
      .on('system', {}, ({ extension, status }) => {
        // Changes written before the database subscription is ready are not replayed.
        if (extension === 'postgres_changes' && status === 'ok') refresh();
      })
      .subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [active, cache, uid]);
}

export function useDiscovery(uid: string, { relationship, ...filters }: Filters) {
  return useInfiniteQuery({
    queryKey: [uid, 'discovery_map', relationship, filters], initialPageParam: 0, refetchInterval: 45000,
    queryFn: async ({ pageParam }): Promise<Page> => ({
      ...await rpcOutput('friend_discovery', relationship, { ...filters, offset: pageParam }, pageSchema),
      receivedAt: Date.now(),
    }),
    getNextPageParam: (last) => last.nextOffset ?? undefined,
  });
}
