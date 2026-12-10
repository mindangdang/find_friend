import { matchesActivitySlot, readActivityPlan, type ActivitySlot } from '@/features/experience-programs/availability';
import type { Program } from '@/features/experience-programs/contract';
import { activitySearchKey, type IntentCatalog } from '@/features/meeting-intents/contract';

export const situations = [
  { label: '강아지 산책', q: '강아지 산책', icon: 'sun' },
  { label: '오늘 저녁 밥', q: '오늘 저녁 같이 밥', icon: 'coffee' },
  { label: '주말에 뭐 하지?', q: '주말에 할 만한 활동', icon: 'calendar' },
  { label: '퇴근 후 운동', q: '퇴근 후 운동', icon: 'activity' },
  { label: '카페에서 공부', q: '카공', icon: 'book-open' },
  { label: '공강에 무료 활동', q: '공강에 무료 활동', icon: 'compass' },
] as const;

export type When = 'any' | 'today' | 'evening' | 'weekend' | 'todayEvening';
const localTime = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short', hour: '2-digit', hourCycle: 'h23',
});
const calendarDay = (parts: Intl.DateTimeFormatPart[]) => parts.filter(({ type }) => ['year', 'month', 'day'].includes(type))
  .map(({ value }) => value).join('-');

export function matchesTime(start: string | null, when: When, now = new Date()) {
  if (when === 'any') return true;
  if (!start || !Number.isFinite(Date.parse(start)) || Date.parse(start) < now.getTime()) return false;
  const parts = localTime.formatToParts(new Date(start));
  if ((when === 'today' || when === 'todayEvening') && calendarDay(parts) !== calendarDay(localTime.formatToParts(now))) return false;
  if (when === 'today') return true;
  if (when === 'weekend') return ['Sat', 'Sun'].includes(parts.find(({ type }) => type === 'weekday')?.value ?? '');
  const hour = Number(parts.find(({ type }) => type === 'hour')?.value);
  return hour >= 18 && hour < 23;
}

export function matchesThisWeekend(start: string | null, now = new Date()) {
  if (!start || !matchesTime(start, 'weekend', now)) return false;
  const current = localTime.formatToParts(now);
  const weekday = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(current.find(({ type }) => type === 'weekday')?.value ?? '');
  const sunday = Date.parse(calendarDay(current) + 'T00:00:00Z') + (6 - weekday) * 86_400_000;
  return calendarDay(localTime.formatToParts(new Date(start))) <= new Date(sunday).toISOString().slice(0, 10);
}

const activityInterests: Record<string, string> = {
  'cafe-study': 'coffee', 'pet-walk': 'walk', walk: 'walk', running: 'run', climbing: 'run',
  taekwondo: 'run', tennis: 'run', exhibition: 'show', 'reading-club': 'book',
  'food-tour': 'food', cooking: 'food', photography: 'photo', 'board-games': 'game',
};

export function rankLocalPrograms(programs: Program[], region: string, interests: string[] = [], now = Date.now()) {
  const ranked = programs.flatMap((program) => {
    if (!program.available) return [];
    const startsAt = Date.parse(program.nextStartsAt ?? program.startsAt ?? '');
    if (!(startsAt >= now)) return [];
    return [{ program, startsAt, local: Number(program.region === region),
      interest: Number(interests.includes(activityInterests[program.activity])) }];
  });
  ranked.sort((a, b) => b.local - a.local || b.interest - a.interest || a.startsAt - b.startsAt);
  return ranked.map(({ program }) => program);
}

export function searchIntent(input: string, catalog?: IntentCatalog) {
  const normalized = input.trim().slice(0, 120);
  const when: When = normalized.includes('오늘') ? (normalized.includes('저녁') ? 'todayEvening' : 'today') : normalized.includes('주말') ? 'weekend'
    : /저녁|퇴근/.test(normalized) ? 'evening' : 'any';
  const peerAge = normalized.includes('또래');
  const plan = readActivityPlan(normalized);
  const topic = plan.topic.replace(/오늘|퇴근\s*후|저녁|주말(에)?|할\s*만한\s*활동|같이|좋아하는|또래|사람|새로운\s*취미/gu, ' ').trim();
  const key = activitySearchKey(topic === '밥' ? '식사' : topic);
  const activities = catalog?.activities.filter((activity) => key && (
    [activity.label, ...activity.aliases].some((label) => {
      const spelling = activitySearchKey(label);
      return spelling.includes(key) || (spelling.length > 1 && key.includes(spelling));
    }) || activity.tags.some((tag) => activitySearchKey(tag) === key)
  )) ?? [];
  return { ...plan, when, peerAge, key, topic, activityIds: new Set(activities.map((activity) => activity.id)) };
}

export function matchingActivityPrograms(eligible: Program[], facts: ReadonlyMap<string, { upcoming: string[] }>,
  intent: Pick<ReturnType<typeof searchIntent>, 'activityIds' | 'key'>,
  { when, slot, short, region }: { when: When; slot: ActivitySlot; short: boolean; region: string }) {
  const matching = eligible.filter((program) =>
    (intent.activityIds.has(program.activity) || !intent.key ||
      [program.title, program.partnerName ?? ''].some((value) => activitySearchKey(value).includes(intent.key)))
    && [program.nextStartsAt ?? program.startsAt, ...(short ? [] : facts.get(program.id)?.upcoming ?? [])]
      .some((date) => matchesTime(date, when) && matchesActivitySlot(date, slot)));
  const openFirst = rankLocalPrograms(matching, region);
  const ranked = new Set(openFirst);
  return [...openFirst, ...matching.filter((program) => !ranked.has(program))];
}

type ActivitySignals = { upcoming: string[]; repeat: number; peerMatch?: boolean; commonMatch?: boolean;
  peopleFit?: number | null; venueKm?: number | null };
type QualitySignals = { fun: number; exchange: number; host: number; count?: number | null };
export type ExchangePreference = 'any' | 'talk' | 'focus';

export function rankActivityPrograms(programs: Program[], region: string, interests: string[],
  facts: ReadonlyMap<string, ActivitySignals>, now = Date.now(),
  quality: ReadonlyMap<string, QualitySignals | null> = new Map(), exchange: ExchangePreference = 'any') {
  const ranked = rankLocalPrograms(programs, region, interests, now).map((program, index) => {
    const evidence = facts.get(program.id);
    const interest = interests.includes(activityInterests[program.activity]);
    const people = evidence?.peopleFit ?? ((evidence?.peerMatch || evidence?.commonMatch)
      ? (Number(evidence.peerMatch ?? false) + Number(evidence.commonMatch ?? false)) / 2 : 0.5);
    const recurrence = evidence ? Math.min(evidence.upcoming.length / 4, 1) * 0.75 + Math.min(evidence.repeat / 3, 1) * 0.25 : 0;
    const scheduleAndRegion = evidence?.venueKm == null ? (program.region === region ? 0.75 : 0.5)
      : 1 / (1 + evidence.venueKm / 5);
    const ratings = quality.get(program.id);
    const observedExchange = ratings ? (ratings.exchange - 1) / 4 : 0.5;
    const preferredExchange = exchange === 'talk' ? observedExchange : exchange === 'focus' ? 1 - observedExchange : 0.5;
    const confidence = ratings?.count ? ratings.count / (ratings.count + 5) : 0;
    const operatingQuality = ratings ? 0.5 + ((ratings.fun + ratings.host - 2) / 8 - 0.5) * confidence : 0.5;
    return { program, index, interest, score: 0.35 * Number(interest) + 0.20 * people + 0.15 * recurrence +
      0.10 * scheduleAndRegion + 0.10 * preferredExchange + 0.10 * operatingQuality };
  });
  return ranked.sort((a, b) => Number(b.interest) - Number(a.interest) || b.score - a.score || a.index - b.index).map(({ program }) => program);
}
