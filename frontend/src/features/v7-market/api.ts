import { useQuery } from '@tanstack/react-query';
import { randomUUID } from 'expo-crypto';
import { Platform } from 'react-native';
import { z } from 'zod';
import { queryClient, useApp, useData } from '@/lib/api';
import { configured } from '@/lib/config';
import { rpcOutput } from '@/infrastructure/supabase/rpc';
import type { RpcBody } from '@/infrastructure/supabase/contracts';
import { marketCohort, marketOps, marketPublicCatalog, marketWait, type MarketCell } from './contract';

type MarketAction = 'catalog' | 'visit' | 'cohort' | 'track' | 'my_wait' | 'wait' | 'withdraw'
  | 'ops_access' | 'ops_catalog' | 'ops_campaign' | 'ops_supply' | 'ops_unlist' | 'ops_review' | 'ops_experiment';
type Observation = 'people_browsed' | 'activities_browsed' | 'opportunity_viewed' | 'proposal_viewed';

function marketRpc<Schema extends z.ZodType>(action: MarketAction, body: RpcBody, schema: Schema) {
  return rpcOutput('v7_market', action, body, schema);
}

export function useMarketCatalog() {
  return useQuery({ queryKey: ['v7_market', 'catalog'], enabled: configured,
    staleTime: 60_000, queryFn: () => marketRpc('catalog', {}, marketPublicCatalog) });
}

export function useMarketCohort() {
  const uid = useApp((state) => state.uid);
  const profile = useData('self');
  return useQuery({ queryKey: [uid, 'v7_market', 'cohort'], enabled: configured && Boolean(uid && profile.data?.active),
    staleTime: 5 * 60_000, queryFn: () => marketRpc('cohort', {}, marketCohort) });
}

const trackedObservations = new Map<Observation, string>();
export function trackMarketEvent(event: Observation) {
  const uid = useApp.getState().uid;
  const cohort = queryClient.getQueryData([uid, 'v7_market', 'cohort']);
  if (!configured || !uid || !cohort) return;
  const key = `${uid}:${new Date().toISOString().slice(0, 10)}`;
  if (trackedObservations.get(event) === key) return;
  trackedObservations.set(event, key);
  void marketRpc('track', { event }, z.null()).catch(() => {
    if (trackedObservations.get(event) === key) trackedObservations.delete(event);
  });
}

let visitor: string | undefined;
const recordedVisits = new Set<string>();
export function trackMarketVisit(event: 'preview_viewed' | 'preview_filtered') {
  if (!configured || !useApp.getState().ready || useApp.getState().uid || recordedVisits.has(event)) return;
  if (!visitor) {
    try {
      const key = 'dongne-v7-public-session';
      const storage = Platform.OS === 'web' ? globalThis.sessionStorage : undefined;
      visitor = storage?.getItem(key) ?? randomUUID();
      storage?.setItem(key, visitor);
    } catch {
      return;
    }
  }
  recordedVisits.add(event);
  void marketRpc('visit', { event, visitor }, z.boolean()).catch(() => recordedVisits.delete(event));
}

export function useMarketWait(active: boolean) {
  const uid = useApp((state) => state.uid);
  return useQuery({ queryKey: [uid, 'v7_market', 'wait'], enabled: configured && Boolean(uid && active),
    queryFn: () => marketRpc('my_wait', {}, z.array(marketWait)) });
}

export async function updateMarketWait(request: { cell: MarketCell } | { id: string }) {
  const uid = useApp.getState().uid;
  await ('cell' in request ? marketRpc('wait', request.cell, z.boolean())
    : marketRpc('withdraw', { id: request.id }, z.boolean()));
  await queryClient.invalidateQueries({ queryKey: [uid, 'v7_market', 'wait'] });
}

export function useMarketOps() {
  const uid = useApp((state) => state.uid);
  const access = useQuery({ queryKey: [uid, 'v7_market', 'ops_access'], enabled: Boolean(uid),
    queryFn: () => marketRpc('ops_access', {}, z.boolean()) });
  const dashboard = useQuery({ queryKey: [uid, 'v7_market', 'ops'], enabled: access.data === true,
    queryFn: () => marketRpc('ops_catalog', {}, marketOps) });
  return { access, dashboard };
}

export async function updateMarketOps(action: Extract<MarketAction, `ops_${string}`>, body: RpcBody) {
  const uid = useApp.getState().uid;
  await marketRpc(action, body, z.boolean());
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: [uid, 'v7_market', 'ops'] }),
    queryClient.invalidateQueries({ queryKey: ['v7_market', 'catalog'] }),
  ]);
}
