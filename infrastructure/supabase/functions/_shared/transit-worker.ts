export type Coordinates = { lat: number; lon: number };
export type TransitResult = { status: 'OK'; minutes: number } | { status: 'NO_ROUTE' } | { status: 'UNAVAILABLE' };
export type TransitProvider = (from: Coordinates, to: Coordinates, signal: AbortSignal) => Promise<TransitResult>;
type RouteTask = {
  fromId: string; toId: string; fromRevision: string; toRevision: string; leaseId: string;
  from: Coordinates; to: Coordinates;
};

export const batchSize = 6;
const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function id(value: unknown): value is string {
  return typeof value === 'string' && uuid.test(value);
}

function coordinates(value: unknown): value is Coordinates {
  return record(value) && typeof value.lat === 'number' && Math.abs(value.lat) <= 90
    && typeof value.lon === 'number' && Math.abs(value.lon) <= 180;
}

function task(value: unknown): value is RouteTask {
  return record(value) && id(value.fromId) && id(value.toId) && value.fromId !== value.toId
    && id(value.fromRevision) && id(value.toRevision) && id(value.leaseId)
    && coordinates(value.from) && coordinates(value.to);
}

export async function processTransitBatch(
  input: unknown, provider: TransitProvider, signal: AbortSignal,
  current: (task: RouteTask) => Promise<boolean>,
  store: (task: RouteTask, result: Exclude<TransitResult, { status: 'UNAVAILABLE' }>) => Promise<boolean>,
) {
  if (!Array.isArray(input) || input.length > batchSize || !input.every(task)) throw new Error('Invalid transit batch');
  const unique = [...new Map(input.map((route) => [route.leaseId, route])).values()];
  let updated = 0;
  for (let start = 0; start < unique.length && !signal.aborted; start += 3) {
    const results = await Promise.allSettled(unique.slice(start, start + 3).map(async (route) => {
      if (!await current(route) || signal.aborted) return false;
      const result = await provider(route.from, route.to, signal);
      return !signal.aborted && result.status !== 'UNAVAILABLE' && await store(route, result);
    }));
    updated += results.filter((result) => result.status === 'fulfilled' && result.value).length;
  }
  return { updated, hasMore: input.length === batchSize };
}
