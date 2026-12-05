import { useInfiniteQuery, useMutation, useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { idSchema, type RpcBody } from '@/infrastructure/supabase/contracts';
import { rpcOutput, type JsonRpc } from '@/infrastructure/supabase/rpc';
import { queryClient, useApp } from '@/lib/api';

export const activitySchema = z.object({
  id: idSchema, kind: z.enum(['EVENT', 'ACTIVITY_RECIPE']),
  title: z.string(), summary: z.string(), category: z.string(), region: z.string(), place: z.string(),
  address: z.string().nullable(), startsAt: z.string().nullable(), endsAt: z.string().nullable(), hours: z.string().nullable(),
  bookingUrl: z.url({ protocol: /^https$/ }).nullable(), sourceUrl: z.url({ protocol: /^https$/ }).nullable(),
  source: z.string(), fixture: z.boolean(), verifiedAt: z.string().nullable(), reservation: z.boolean(),
  costMin: z.int(), costMax: z.int(), duration: z.int(), minPeople: z.int(), maxPeople: z.int(), season: z.string(),
  indoors: z.boolean(), steps: z.array(z.string()), supplies: z.array(z.string()), roles: z.array(z.string()),
  alternative: z.string().nullable(), firstMeetingTip: z.string().nullable(), safety: z.string().nullable(),
  image: z.string().nullable(), featured: z.boolean(), saved: z.boolean(), publicInterest: z.boolean(),
  status: z.string(), hasPublicPlace: z.boolean(),
});
export type Activity = z.infer<typeof activitySchema>;

const flagNames = z.enum(['activities', 'activity_matching', 'availability', 'group_memories', 'memory_photos', 'group_quests', 'meeting_followups', 'group_planner']);
export function useExperienceFlags(enabled = true) {
  const uid = useApp((state) => state.uid);
  return useQuery({
    queryKey: [uid, 'experience_flags'],
    queryFn: () => rpcOutput('experience_catalog', 'flags', {}, z.record(flagNames, z.boolean())),
    enabled: Boolean(uid) && enabled, staleTime: 60000,
  });
}

export const sections = [
  ['all', '전체'], ['event', '행사'], ['recipe', '활동 레시피'], ['saved', '저장한 놀거리'],
  ['nearby', '내 생활권'], ['first', '첫 만남'], ['budget', '2만 원 이하'], ['indoor', '실내'], ['ending', '곧 종료'],
] as const;
export type ActivitySection = typeof sections[number][0];

export function useActivities(section: ActivitySection, enabled: boolean) {
  const uid = useApp((state) => state.uid);
  return useInfiniteQuery({
    queryKey: [uid, 'activity_feed', section], initialPageParam: 0, enabled: !!uid && enabled,
    queryFn: ({ pageParam }) => rpcOutput('experience_catalog', 'feed', { section, offset: pageParam }, z.array(activitySchema).max(12)),
    getNextPageParam: (last, _pages, offset) => last.length === 12 && offset < 240 ? offset + 12 : undefined,
  });
}

export function useActivity(id?: string) {
  const uid = useApp((state) => state.uid);
  return useQuery({
    queryKey: [uid, 'activity_detail', id], enabled: !!uid && idSchema.safeParse(id).success,
    queryFn: () => rpcOutput('experience_catalog', 'detail', { id }, activitySchema.nullable()),
  });
}

type WriteRpc = Extract<JsonRpc, 'experience_catalog_write' | 'group_experience_write'>;
const writeResult = z.union([z.object({ ok: z.literal(true), id: z.undefined().optional() }), z.object({ id: idSchema })]);

export function useExperienceWrite(rpc: WriteRpc) {
  return useMutation({
    mutationFn: ({ action, body }: { action: string; body: RpcBody }) => rpcOutput(rpc, action, body, writeResult),
    onMutate: () => useApp.getState().uid,
    onSuccess: async (_result, { action }, uid) => {
      if (!uid || uid !== useApp.getState().uid || action === 'view' || action === 'report') return;
      const names = new Set(['activity_detail', 'activity_feed', 'discovery_map', 'social_wishlist', 'situation_home', 'intent_catalog', 'group_experience', 'groups', 'group', 'chat',
        'meetings', 'meeting', 'invites', 'notifications']);
      await queryClient.invalidateQueries({ predicate: ({ queryKey }) => queryKey[0] === uid && names.has(String(queryKey[1])) });
    },
  });
}

export function activityBudget(activity: Activity) {
  if (activity.costMax === 0) return '무료';
  const formatted = (amount: number) => amount.toLocaleString('ko-KR');
  return activity.costMin === activity.costMax ? `${formatted(activity.costMax)}원` :
    `${formatted(activity.costMin)}~${formatted(activity.costMax)}원`;
}
