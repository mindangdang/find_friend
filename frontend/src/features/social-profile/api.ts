import { type InfiniteData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { idSchema } from '@/infrastructure/supabase/contracts';
import { rpcOutput } from '@/infrastructure/supabase/rpc';
import { useApp } from '@/lib/api';

export const trustSchema = z.object({
  identity: z.boolean(), face: z.boolean(), meetings: z.int().nonnegative(), repeats: z.int().nonnegative(),
  recent: z.boolean(), rate: z.int().min(0).max(100).nullable(),
});
export type Trust = z.infer<typeof trustSchema>;
const fieldSchema = z.object({ key: z.string(), value: z.string() });
const ownSchema = z.object({ lifestyle: z.array(fieldSchema.extend({ public: z.boolean() })), trust: trustSchema });
const profileSchema = z.object({ lifestyle: z.array(fieldSchema.extend({ common: z.boolean() })), trust: trustSchema });
const wishlistSchema = z.object({
  items: z.array(z.object({ id: idSchema, title: z.string(), kind: z.enum(['EVENT', 'ACTIVITY_RECIPE']), common: z.boolean() })),
  nextOffset: z.int().nullable(),
});
type WishlistPage = z.infer<typeof wishlistSchema> | null;

export function useOwnSocialProfile() {
  const uid = useApp((state) => state.uid);
  const cache = useQueryClient();
  const key = [uid, 'lifestyle_mine'];
  const result = useQuery({ queryKey: key, enabled: Boolean(uid), queryFn: () => rpcOutput('social_profile', 'mine', {}, ownSchema) });
  const save = useMutation({
    mutationFn: ({ key, value, public: shared }: { key: string; value: string | null; public?: boolean }) =>
      rpcOutput('social_profile', 'set_lifestyle', { key, value, public: shared }, ownSchema),
    onSuccess: (data) => { if (uid === useApp.getState().uid) cache.setQueryData(key, data); },
  });
  return { result, save };
}

export function useSocialProfile(id?: string) {
  const uid = useApp((state) => state.uid);
  return useQuery({
    queryKey: [uid, 'social_profile', id], enabled: Boolean(uid && id), refetchInterval: 30_000,
    queryFn: () => rpcOutput('social_profile', 'view', { id }, profileSchema.nullable()),
  });
}

export function useWishlist(id: string, full: boolean) {
  const uid = useApp((state) => state.uid);
  const key = [uid, 'social_wishlist', id, full] as const;
  return useInfiniteQuery<WishlistPage, Error, InfiniteData<WishlistPage, number>, typeof key, number>({
    queryKey: key, enabled: Boolean(uid && id), initialPageParam: 0,
    refetchInterval: 15_000,
    placeholderData: (previous, query) => query?.queryKey[0] === uid && query?.queryKey[2] === id ? previous : undefined,
    queryFn: ({ pageParam }) => rpcOutput('social_profile', 'wishlist', { id, full, offset: pageParam }, wishlistSchema.nullable()),
    getNextPageParam: (last) => last?.nextOffset ?? undefined,
  });
}
