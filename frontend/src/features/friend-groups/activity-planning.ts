type Template = {
  id: string; title: string; minutes: number; cost: string; interests: string[]; purposes: string[];
};

const templates: Template[] = [
  { id: 'study', title: '카페 공부', minutes: 90, cost: '음료비 각자 부담', interests: ['coffee', 'book'], purposes: ['study'] },
  { id: 'food', title: '같이 식사하기', minutes: 60, cost: '식비 각자 부담', interests: ['food'], purposes: ['friend'] },
  { id: 'walk', title: '산책', minutes: 45, cost: '', interests: ['walk', 'photo'], purposes: ['friend'] },
  { id: 'run', title: '러닝', minutes: 60, cost: '', interests: ['run'], purposes: ['exercise'] },
  { id: 'badminton', title: '배드민턴', minutes: 90, cost: '시설·장비 비용 별도', interests: [], purposes: ['exercise'] },
  { id: 'game', title: '보드게임', minutes: 120, cost: '매장 이용료 별도', interests: ['game'], purposes: ['hobby'] },
];

export const activityTemplates = [...templates,
  { id: 'custom', title: '자유 활동', minutes: 60, cost: '', interests: [], purposes: [] },
];

type Signals = { interests: string[]; purposes: string[]; schedule: string[]; lowBudget: boolean };

export function firstActivities(signals?: Signals) {
  return templates.map((template) => {
    const interest = template.interests.some((item) => signals?.interests.includes(item));
    const purpose = template.purposes.some((item) => signals?.purposes.includes(item));
    const budget = Boolean(signals?.lowBudget && !template.cost);
    return { ...template, score: Number(interest) * 4 + Number(purpose) * 2 + Number(budget),
      reason: interest ? '그룹 공통 관심사예요.' : purpose ? '그룹의 만남 목적과 맞아요.'
        : budget ? '그룹에서 선호하는 비용 범위예요.' : '가볍게 함께하기 좋아요.' };
  }).sort((a, b) => b.score - a.score).slice(0, 3);
}

const DAY = 86_400_000;
const MINUTE = 60_000;
const SEOUL = 9 * 3_600_000;

export function seoulDay(time: number, offset = 0) {
  return new Date(time + SEOUL + offset * DAY).toISOString().slice(0, 10);
}

export function seoulTime(day: string, hour: number, minute = 0) {
  const pad = (part: number) => String(part).padStart(2, '0');
  return day + 'T' + pad(hour) + ':' + pad(minute) + ':00+09:00';
}

export function upcomingWeekend(now: number) {
  const weekday = new Date(now + SEOUL).getUTCDay();
  if (weekday === 6 && Date.parse(seoulTime(seoulDay(now), 14)) > now) return seoulDay(now);
  if (weekday === 6) return seoulDay(now, 1);
  if (weekday === 0 && Date.parse(seoulTime(seoulDay(now), 14)) > now) return seoulDay(now);
  return seoulDay(now, (6 - weekday + 7) % 7);
}

export function isCandidate(value: string, now: number) {
  const timestamp = Date.parse(value);
  return timestamp > now && timestamp <= now + 60 * DAY;
}

export function nextCandidate(now: number, existing: string[]) {
  const latest = Math.max(now, ...existing.map(Date.parse).filter(Number.isFinite));
  const start = Math.floor((latest + SEOUL) / (30 * MINUTE) + 1) * 30 * MINUTE - SEOUL;
  const evening = Date.parse(seoulTime(seoulDay(start), 19));
  const preferred = evening >= start ? evening : start;
  return new Date(isCandidate(new Date(preferred).toISOString(), now) ? preferred : start).toISOString();
}

export function preferredCandidate(now: number, schedules: string[] = []) {
  const hours: Record<string, number> = {
    WEEKDAY_MORNING: 10, WEEKDAY_LUNCH: 12, WEEKDAY_AFTERNOON: 15, WEEKDAY_EVENING: 19, WEEKEND: 14,
  };
  for (let offset = 0; offset < 7; offset++) {
    const day = seoulDay(now, offset);
    const weekday = new Date(day).getUTCDay();
    const weekend = weekday === 0 || weekday === 6;
    const options = schedules.filter((slot) => (slot === 'WEEKEND') === weekend && slot in hours)
      .map((slot) => seoulTime(day, hours[slot])).sort();
    const first = options.find((option) => isCandidate(option, now));
    if (first) return first;
  }
  return nextCandidate(now, []);
}

export function seoulParts(value: string) {
  const local = new Date(Date.parse(value) + SEOUL).toISOString();
  return { day: local.slice(0, 10), hour: Number(local.slice(11, 13)), minute: Number(local.slice(14, 16)) };
}
