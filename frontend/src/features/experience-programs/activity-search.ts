import { activitySearchKey } from '@/features/meeting-intents/contract';
import { socialSource } from '@/lib/product-observation';
import { idSchema } from '@/infrastructure/supabase/contracts';
import { matchesActivityRegion, matchesActivitySlot, readActivityPlan, type ActivitySlot } from './availability';

type RouteParams = Record<string, string | string[] | undefined>;
const text = (value: RouteParams[string], limit: number) => typeof value === 'string' ? value.slice(0, limit).trim() : '';
const number = (value: string) => /^\d{1,8}$/.test(value) ? Number(value) : undefined;

export function legacySearchParams(params: RouteParams) {
  const max = text(params.max, 8);
  return {
    q: text(params.q ?? params.query ?? params.interest, 120) || undefined,
    max: number(max) === undefined ? undefined : max,
    region: text(params.region, 60) || undefined,
  };
}

export function jointActivityParams(params: RouteParams) {
  const scope = text(params.scope, 30);
  return {
    peer: idSchema.safeParse(params.peer).data,
    source: socialSource(params.source),
    cohort: idSchema.safeParse(params.cohort).data,
    scopeId: idSchema.safeParse(params.scopeId).data,
    scope: ['friend_group', 'recall', 'matched', 'global', 'program', 'friends', 'community', 'attended', 'saved'].includes(scope) ? scope : undefined,
  };
}

export type ActivityFilters = {
  q: string; size: 'all' | 'small' | 'large'; kind: string; region: string; max: string;
  from: string; to: string; slot: ActivitySlot; nearby: string; available: boolean; beginner: boolean;
  saved: boolean; sort: 'default' | 'date' | 'price';
};

export function initialFilters(params: RouteParams = {}): ActivityFilters {
  const initial = legacySearchParams(params);
  return { q: initial.q ?? '', size: 'all', kind: '', region: initial.region ?? '', max: initial.max ?? '',
    from: '', to: '', slot: 'ANY', nearby: '', available: false, beginner: false, saved: false, sort: 'default' };
}

export function dayBoundary(day: string, end = false) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return undefined;
  const utc = Date.parse(day);
  if (!Number.isFinite(utc) || new Date(utc).toISOString().slice(0, 10) !== day) return undefined;
  return day + (end ? 'T23:59:59.999+09:00' : 'T00:00:00+09:00');
}

export function validSearchDates(filters: ActivityFilters) {
  return (!filters.from || Boolean(dayBoundary(filters.from))) && (!filters.to || Boolean(dayBoundary(filters.to)))
    && (!filters.from || !filters.to || filters.from <= filters.to);
}

export type ActivitySearchFields = {
  id: string; title: string; size: 'small' | 'large'; topic: string[]; region?: string | null; starts: string[];
  available: boolean; price?: number; km?: number | null; saved?: boolean; beginner?: boolean;
};

export function activityMatcher(filters: ActivityFilters, now: number) {
  const plan = readActivityPlan(filters.q);
  const words = plan.topic.split(/[\s,]+/u).map(activitySearchKey).filter(Boolean);
  const fullQuery = activitySearchKey(filters.q);
  const kind = activitySearchKey(filters.kind);
  const max = number(filters.max) ?? plan.budget;
  const km = number(filters.nearby);
  const from = Date.parse(dayBoundary(filters.from) ?? '');
  const to = Date.parse(dayBoundary(filters.to, true) ?? '');
  return (item: ActivitySearchFields) => {
    const types = item.topic.map(activitySearchKey);
    const title = activitySearchKey(item.title);
    const titleMatch = Boolean(fullQuery && title.includes(fullQuery));
    const slot = filters.slot === 'ANY' && !titleMatch ? plan.slot : filters.slot;
    return (filters.size === 'all' || filters.size === item.size)
      && (!filters.available || item.available) && (!filters.beginner || item.beginner)
      && (!filters.saved || item.saved) && (!kind || types.some((value) => value.includes(kind)))
      && (titleMatch || words.every((word) => title.includes(word) || types.some((value) => value.includes(word))))
      && matchesActivityRegion(item.region ?? null, filters.region) &&
      (max === undefined || item.price !== undefined && item.price <= max)
      && (km === undefined || item.km != null && item.km <= km)
      && ((slot === 'ANY' && !Number.isFinite(from) && !Number.isFinite(to)) || item.starts.some((start) => {
        const time = Date.parse(start);
        return (!Number.isFinite(from) || time >= from) && (!Number.isFinite(to) || time <= to)
          && matchesActivitySlot(start, slot, now);
      }));
  };
}

export function orderActivity<T extends ActivitySearchFields>(items: T[], sort: ActivityFilters['sort']) {
  if (sort === 'default') return items;
  const value = (item: T) => sort === 'price' ? item.price : item.starts[0] ? Date.parse(item.starts[0]) : undefined;
  return items.slice().sort((a, b) => (value(a) ?? Infinity) - (value(b) ?? Infinity));
}
