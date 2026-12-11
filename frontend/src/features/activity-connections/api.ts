import { useMutation, useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { idSchema, type RpcBody } from '@/infrastructure/supabase/contracts';
import { rpcOutput } from '@/infrastructure/supabase/rpc';
import { queryClient, supabase, useApp } from '@/lib/api';
import type { SocialSource } from '@/lib/product-observation';

export const activityScope = z.enum(['program', 'community']);
export type ActivityScope = z.infer<typeof activityScope>;
export const conversationScope = z.enum(['program', 'community', 'private', 'pod']);
export type ConversationScope = z.infer<typeof conversationScope>;

export const activityFacts = z.object({
  id: idSchema, active30: z.number(), repeat: z.number(), confirmed: z.number(), publicCount: z.number(),
  upcoming: z.array(z.string()), sessions: z.number(), nextConfirmed: z.number().nullable(),
  peerMatch: z.boolean().optional(), commonMatch: z.boolean().optional(),
  peopleFit: z.number().min(0).max(1).nullish(), venueKm: z.number().nonnegative().nullish(),
  ageDistribution: z.array(z.string()).nullish(),
});
export type ActivityFacts = z.infer<typeof activityFacts>;

const candidate = z.object({
  id: idSchema, nickname: z.string(), photo: z.string().nullable(), bio: z.string().nullable(),
  age: z.number().nullable(), interests: z.array(z.string()), met: z.boolean(), saved: z.boolean(),
  contact: z.boolean(), newcomer: z.boolean(),
});
export type Candidate = z.infer<typeof candidate>;
const board = z.object({
  open: z.boolean(), publicCount: z.number(), facts: activityFacts.nullish(), recommended: z.array(candidate),
  people: z.array(candidate), saved: z.array(candidate), more: z.boolean(),
});

const introduction = z.object({
  id: idSchema, scope: z.enum(['program', 'community', 'friend_group', 'recall']), context: idSchema, incoming: z.boolean(), peer: idSchema, nickname: z.string(),
  activity: z.string().nullable(), createdAt: z.string(), body: z.string(), photo: z.string().nullable().default(null),
  jointAllowed: z.boolean().optional(), pairAllowed: z.boolean().optional(),
  state: z.enum(['PENDING', 'ACCEPTED', 'DECLINED', 'WITHDRAWN', 'EXPIRED']),
});
const matchedFriend = z.object({
  id: idSchema, introductionId: idSchema, nickname: z.string(), photo: z.string().nullable(),
  chatId: idSchema.nullable(), jointAllowed: z.boolean(),
});
const privateChat = z.object({
  id: idSchema, nickname: z.string(), photo: z.string().nullable(),
  lastMessage: z.string().nullable(), lastMessageAt: z.string().nullable(),
});
const programNotice = z.object({
  id: idSchema, title: z.string(), state: z.enum(['OFFERED', 'APPROVAL_PENDING', 'WAITING_TERMS', 'PAYMENT_PENDING', 'CONFIRMED']),
  announcement: z.string(), requirements: z.string(), nextStartsAt: z.string(), needsReconfirmation: z.boolean(),
});
const evidence = z.string().nullable();
const conversation = z.object({
  context: introduction.nullable(), posts: z.array(z.object({
    id: idSchema, text: z.string(), mine: z.boolean(), nickname: z.string(), role: z.string().nullable(),
    createdAt: z.string(),
  })),
});

export const connectionQueryKey = 'activity_connections';
export const factsQueryKey = 'activity_card_facts';

function useActivityQuery<Schema extends z.ZodType>(
  action: string, body: RpcBody, schema: Schema, enabled: boolean, interval?: number,
) {
  const uid = useApp((state) => state.uid);
  return useQuery({
    queryKey: [uid, connectionQueryKey, action, body], enabled: Boolean(uid) && enabled,
    refetchOnMount: action === 'board' ? true : 'always', refetchInterval: interval,
    staleTime: action === 'board' ? 5000 : 0,
    queryFn: () => rpcOutput(body.scope === 'pod' || action === 'pod_status' ? 'social_pods' : 'activity_connections',
      action === 'pod_status' ? 'status' : action, body, schema),
  });
}

export function useActivityFacts(ids: string[]) {
  const ready = useApp((state) => state.ready);
  const uid = useApp((state) => state.uid);
  const selected = ids.slice(0, 60);
  return useQuery({
    queryKey: [uid, factsQueryKey, selected], enabled: ready && selected.length > 0, staleTime: 30_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('activity_card_facts', { ids: selected });
      if (error) throw new Error('활동의 참가 현황을 읽지 못했어요.');
      return z.array(activityFacts).parse(data);
    },
  });
}

const listContext = z.array(z.object({
  scope: activityScope, id: idSchema, km: z.number().nullable(), active30: z.number().nullable(), mock: z.boolean(),
}));

export function useActivityListContext(programs: string[], groups: string[]) {
  const uid = useApp((state) => state.uid);
  const programIds = programs.slice(0, 60).sort();
  const groupIds = groups.slice(0, 60).sort();
  return useQuery({
    queryKey: [uid, 'activity_list_context', programIds, groupIds],
    enabled: Boolean(uid && (programIds.length || groupIds.length)), staleTime: 30_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('activity_list_context', { program_ids: programIds, group_ids: groupIds });
      if (error) throw new Error('활동 목록의 거리와 참여 기록을 읽지 못했어요.');
      return listContext.parse(data);
    },
  });
}

export function distanceLabel(km: number, mock: boolean) {
  return (mock ? '가상 직선 ' : '직선 ') + (km < 0.1 ? '100m 미만' : km.toFixed(1) + 'km');
}

export function useParticipantBoard(scope: ActivityScope, context: string, filter: string, offset: number,
  enabled: boolean, ageRange?: { minAge?: number; maxAge?: number }) {
  return useActivityQuery('board', { scope, context, filter, offset, ...ageRange }, board, enabled, 20000);
}

export function useIntroductions() {
  return useActivityQuery('inbox', {}, z.array(introduction), true, 15000);
}

export function useMatchedFriends(enabled = true) {
  return useActivityQuery('matched_friends', {}, z.array(matchedFriend), enabled);
}

export function usePrivateChats() {
  return useActivityQuery('private_chats', {}, z.array(privateChat), true, 15000);
}

export function useProgramNotices() {
  return useActivityQuery('program_notices', {}, z.array(programNotice), true, 30000);
}

export function useActivityConversation(scope: ConversationScope, context: string, enabled: boolean) {
  return useActivityQuery('conversation', { scope, context }, conversation, enabled, 12000);
}

export function useContactSettings() {
  return useActivityQuery('settings', {}, z.boolean(), true);
}

export function useActivityReportEvidence(report: string, enabled: boolean) {
  return useActivityQuery('report_evidence', { id: report }, evidence, enabled);
}

type Action = 'set_settings' | 'save' | 'introduce' | 'accept' | 'decline' | 'withdraw' | 'post' |
  'report_post' | 'report_introduction' | 'block' | 'block_post' |
  'opt' | 'move' | 'prefer' | 'report_member' | 'block_member' | 'report_program';

export function useActivityConnectionWrite() {
  const uid = useApp((state) => state.uid);
  return useMutation({
    mutationFn: ({ action, body }: { action: Action; body: RpcBody }) =>
      rpcOutput(body.scope === 'pod' || action === 'report_program' ? 'social_pods' : 'activity_connections', action, body, z.union([z.boolean(), introduction])),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: [uid, connectionQueryKey] });
    },
  });
}

export function conversationHref(scope: ConversationScope, id: string) {
  return { pathname: '/activity-conversation/[id]' as const, params: { scope, id } };
}

export function matchedActivityHref(peer: string, introductionId: string, source: SocialSource) {
  return { pathname: '/activities' as const, params: { peer, scope: 'matched', scopeId: introductionId, source } };
}

const podStatus = z.object({
  eligible: z.boolean(), enabled: z.boolean(), room: idSchema.nullable(),
  people: z.array(z.object({ id: idSchema, nickname: z.string(), selected: z.boolean() })),
});

export function usePodStatus(cohort: string, enabled = true) {
  return useActivityQuery('pod_status', { cohort }, podStatus, enabled, 10000);
}
