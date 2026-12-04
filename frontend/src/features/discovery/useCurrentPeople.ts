import { useEffect, useMemo, useState } from 'react';
import type { Person } from '@/lib/types';

type Page = { now: string; receivedAt: number; people: Person[] };

export function useCurrentPeople(pages?: Page[]) {
  const [time, setTime] = useState(Date.now);
  useEffect(() => {
    const now = Date.now();
    const deadlines = (pages ?? []).flatMap((page) => page.people.flatMap(({ intent }) =>
      intent ? [page.receivedAt + Date.parse(intent.endsAt) - Date.parse(page.now)] : []));
    const next = Math.min(...deadlines.filter((end) => end > time));
    if (!Number.isFinite(next)) return;
    const timer = setTimeout(() => setTime(Math.max(Date.now(), next)), Math.max(0, next - now));
    return () => clearTimeout(timer);
  }, [pages, time]);

  return useMemo(() => [...new Map((pages ?? []).flatMap((page) => page.people.map((person) => {
    const endsAt = person.intent && page.receivedAt + Date.parse(person.intent.endsAt) - Date.parse(page.now);
    return [person.id, endsAt && endsAt <= time ? { ...person, intent: null } : person] as const;
  }))).values()], [pages, time]);
}
