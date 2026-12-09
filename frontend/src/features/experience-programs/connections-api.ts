import { useMutation, useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { idSchema, type RpcBody } from '@/infrastructure/supabase/contracts';
import { rpcOutput } from '@/infrastructure/supabase/rpc';
import { queryClient, supabase, useApp } from '@/lib/api';

export const scores = z.object({
  fun: z.number(), welcome: z.number(), exchange: z.number(), host: z.number(), repeat: z.number(),
});
export type Scores = z.infer<typeof scores>;
const quality = z.object({
  state: z.enum(['none', 'collecting', 'ready']), count: z.number().nullable(), scores: scores.nullable(),
});
const publicQuality = quality.extend({ reviews: z.array(z.string()) });
const operatorQuality = quality.extend({ repeatRate: z.number().nullable() });
const review = scores.extend({ review: z.string(), publish: z.boolean() });
const sessionStatus = z.object({ ended: z.boolean(), searchable: z.boolean(), review: review.nullable() });
export const recallFilters = z.object({
  terms: z.array(z.string().min(1).max(24)).max(6).optional(), nickname: z.string().max(24).optional(),
  minAge: z.number().int().min(19).max(120).optional(), maxAge: z.number().int().min(19).max(120).optional(),
  samePod: z.boolean().optional(),
});
export type RecallFilters = z.infer<typeof recallFilters>;
const recallResults = z.array(z.object({
  id: idSchema, nickname: z.string(), bio: z.string(), age: z.number().nullable(), interests: z.array(z.string()),
  photo: z.string().nullable(), matches: z.array(z.string()),
  samePod: z.boolean(), selected: z.boolean(), mutual: z.boolean(),
}));
export const demandSlots = ['ANY', 'WEEKEND', 'WEEKEND_AM', 'WEEKEND_PM', 'WEEKDAY_PM'] as const;
export const demandFrequencies = ['ANY', 'ONCE', 'RECURRING'] as const;
const wishes = z.array(z.object({
  activity: z.string(), label: z.string(), region: z.string(), slot: z.enum(demandSlots), budget: z.number(),
  beginner: z.boolean(), frequency: z.enum(demandFrequencies), nearby: z.boolean(), expiresAt: z.string(),
}));
const demand = z.array(z.object({
  activity: z.string(), label: z.string(), slot: z.enum(demandSlots), count: z.number(), beginner: z.boolean(), budgetFrom: z.number(),
}));

const connectionKey = 'experience_connections';
const qualityKey = 'community_quality';
const demandKey = 'activity_demand';

export function useCommunityQuality(ids: string[]) {
  const selected = ids.slice(0, 60).sort();
  const ready = useApp((state) => state.ready);
  const uid = useApp((state) => state.uid);
  return useQuery({
    queryKey: [uid, qualityKey, selected], enabled: ready && selected.length > 0, staleTime: 30_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('community_quality', { ids: selected });
      if (error) throw new Error('활동 평가를 불러오지 못했어요.');
      return z.array(z.object({ id: idSchema, quality: publicQuality })).parse(data);
    },
  });
}

function useConnections<Schema extends z.ZodType>(action: string, body: RpcBody, schema: Schema, enabled: boolean, live = false) {
  const uid = useApp((state) => state.uid);
  return useQuery({
    queryKey: [uid, connectionKey, action, body], enabled: Boolean(uid) && enabled,
    refetchOnMount: 'always', refetchInterval: live ? 8000 : false, gcTime: live ? 0 : 60_000,
    queryFn: () => rpcOutput('experience_connections', action, body, schema),
  });
}

export function useSessionConnection(session: string) {
  return useConnections('status', { session }, sessionStatus, true);
}
export function useRecall(session: string, filters?: RecallFilters) {
  return useConnections('recall', { session, filters }, recallResults, Boolean(filters), true);
}
export function useSessionReportTargets(session: string, enabled: boolean) {
  return useConnections('report_targets', { session }, z.array(z.object({ id: idSchema, nickname: z.string() })), enabled);
}
export function useMutualPeer(session?: string, peer?: string) {
  return useConnections('mutual_peer', { session, peer }, z.object({ id: idSchema, nickname: z.string() }).nullable(),
    Boolean(session && peer), true);
}
export function useOperatorQuality(cohort: string) {
  return useConnections('operator_quality', { cohort }, operatorQuality, true);
}
export function useConnectionUpdate() {
  const uid = useApp((state) => state.uid);
  return useMutation({
    mutationFn: ({ action, body }: { action: 'consent' | 'interest' | 'review' | 'delete_review' | 'report_session'; body: RpcBody }) =>
      rpcOutput('experience_connections', action, body, z.boolean()),
    onSuccess: async () => {
      await Promise.all([queryClient.invalidateQueries({ queryKey: [uid, connectionKey] }),
        queryClient.invalidateQueries({ queryKey: [uid, qualityKey] }),
        queryClient.invalidateQueries({ queryKey: [uid, 'experience_programs'] })]);
    },
  });
}

function useDemand<Schema extends z.ZodType>(action: string, body: RpcBody, schema: Schema, enabled: boolean) {
  const uid = useApp((state) => state.uid);
  return useQuery({
    queryKey: [uid, demandKey, action, body], enabled: Boolean(uid) && enabled,
    queryFn: () => rpcOutput('activity_demand', action, body, schema),
  });
}
export function useMyWishes(enabled: boolean) {
  return useDemand('mine', {}, wishes, enabled);
}
export function useProviderDemand(partner: string) {
  return useDemand('provider', { partner }, demand, true);
}
export function useDemandUpdate() {
  const uid = useApp((state) => state.uid);
  return useMutation({
    mutationFn: ({ action, body }: { action: 'save' | 'withdraw'; body: RpcBody }) =>
      rpcOutput('activity_demand', action, body, z.boolean()),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [uid, demandKey] }),
  });
}
