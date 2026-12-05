import { useEffect, useMemo, useState } from 'react';
import type { Person } from '@/lib/types';

type Page = { now: string; receivedAt: number; people: Person[] };

export function useCurrentPeople(pages?: Page[]) {
  const [time, setTime] = useState(Date.now);
  useEffect(() => {
    const now = Date.now();
    const deadlines = (pages ?? []).flatMap((page) => page.people.flatMap(({ intent, intents, story }) =>
      [intent?.endsAt, ...intents?.map((item) => item.endsAt) ?? [], story?.expiresAt].flatMap((end) => end ? [page.receivedAt + Date.parse(end) - Date.parse(page.now)] : [])));
    const next = Math.min(...deadlines.filter((end) => end > time));
    if (!Number.isFinite(next)) return;
    const timer = setTimeout(() => setTime(Math.max(Date.now(), next)), Math.max(0, next - now));
    return () => clearTimeout(timer);
  }, [pages, time]);

  return useMemo(() => [...new Map((pages ?? []).flatMap((page) => page.people.map((person) => {
    const expired = (end?: string) => end !== undefined && page.receivedAt + Date.parse(end) - Date.parse(page.now) <= time;
    const intent = expired(person.intent?.endsAt) ? null : person.intent;
    const story = expired(person.story?.expiresAt) ? null : person.story;
    const intents = person.intents?.filter((item) => !expired(item.endsAt));
    return [person.id, { ...person, intent, intents, story }] as const;
  }))).values()], [pages, time]);
}
