import type { IconName } from '@/components/ui';
import type { Program } from '@/features/experience-programs/contract';
import { activitySearchKey, type IntentCatalog } from '@/features/meeting-intents/contract';

export const situations = [
  { label: '강아지 산책', q: '강아지 산책', icon: 'sun' },
  { label: '오늘 저녁 밥', q: '오늘 저녁 같이 밥', icon: 'coffee' },
  { label: '주말에 뭐 하지?', q: '주말에 할 만한 활동', icon: 'calendar' },
  { label: '퇴근 후 운동', q: '퇴근 후 운동', icon: 'activity' },
  { label: '카페에서 공부', q: '카공', icon: 'book-open' },
  { label: '새로운 취미', q: '새로운 취미', icon: 'compass' },
] satisfies { label: string; q: string; icon: IconName }[];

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

const activityInterests: Record<string, string> = {
  'cafe-study': 'coffee', 'pet-walk': 'walk', walk: 'walk', running: 'run', climbing: 'run',
  taekwondo: 'run', tennis: 'run', exhibition: 'show', 'reading-club': 'book',
  'food-tour': 'food', cooking: 'food', photography: 'photo', 'board-games': 'game',
};

export function rankLocalPrograms(programs: Program[], region: string, interests: string[] = [], now = Date.now()) {
  const matchesInterest = (program: Program) => Number(interests.includes(activityInterests[program.activity]));
  return programs.filter((program) => program.available && Date.parse(program.nextStartsAt ?? program.startsAt ?? '') >= now)
    .sort((a, b) => Number(b.region === region) - Number(a.region === region) || matchesInterest(b) - matchesInterest(a) ||
      Date.parse(a.nextStartsAt ?? a.startsAt ?? '') - Date.parse(b.nextStartsAt ?? b.startsAt ?? ''));
}

export function searchIntent(input: string, catalog?: IntentCatalog) {
  const normalized = input.trim().slice(0, 120);
  const when: When = normalized.includes('오늘') ? (normalized.includes('저녁') ? 'todayEvening' : 'today') : normalized.includes('주말') ? 'weekend'
    : /저녁|퇴근/.test(normalized) ? 'evening' : 'any';
  const peerAge = normalized.includes('또래');
  const topic = normalized.replace(/오늘|퇴근\s*후|저녁|주말(에)?|할\s*만한\s*활동|같이|좋아하는|또래|사람|새로운\s*취미/gu, ' ').trim();
  const key = activitySearchKey(topic === '밥' ? '식사' : topic);
  const activities = catalog?.activities.filter((activity) => key && (
    [activity.label, ...activity.aliases].some((label) => {
      const spelling = activitySearchKey(label);
      return spelling.includes(key) || (spelling.length > 1 && key.includes(spelling));
    }) || activity.tags.some((tag) => activitySearchKey(tag) === key)
  )) ?? [];
  return { when, peerAge, key, topic, activityIds: new Set(activities.map((activity) => activity.id)) };
}
