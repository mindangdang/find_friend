import { activitySearchKey } from '@/features/meeting-intents/contract';
import { money, type Program } from './contract';

export const activitySlots = [
  'ANY', 'WEEKEND', 'WEEKEND_AM', 'WEEKEND_PM', 'WEEKDAY_PM', 'WEEKDAY_AM', 'WEEKDAY_LUNCH', 'WEEKDAY_AFTERNOON',
] as const;
export type ActivitySlot = typeof activitySlots[number];
export const slotLabels: Record<ActivitySlot, string> = {
  ANY: '시간 상관없음', WEEKEND: '주말', WEEKEND_AM: '주말 오전', WEEKEND_PM: '주말 오후',
  WEEKDAY_PM: '평일 저녁', WEEKDAY_AM: '평일 오전', WEEKDAY_LUNCH: '평일 점심', WEEKDAY_AFTERNOON: '평일 오후',
};
export const activityFrequencies = ['ANY', 'ONCE', 'RECURRING'] as const;
export type ActivityFrequency = typeof activityFrequencies[number];
export const frequencyLabels: Record<ActivityFrequency, string> = { ANY: '횟수 상관없음', ONCE: '한 번', RECURRING: '여러 회차' };
export const shortSessionMinutes = 90;

const localSlot = new Intl.DateTimeFormat('en', { timeZone: 'Asia/Seoul', weekday: 'short', hour: 'numeric', hourCycle: 'h23' });
const slotWords = /(?:(?:평일|주말|토요일|일요일)(?:에|의)?\s*(?:오전|아침|점심|오후|저녁)?|공강(?:\s*시간)?|수업\s*(?:전후|전|후)|(?:오전|아침|점심|오후)(?:\s*시간)?|퇴근(?:\s*후)?)(?:에는|에|\s*때)?/gu;
const freeWords = /무료(?:로|인)?/u;
const costWords = /(?:\d[\d,]*(?:\.\d+)?\s*(?:[만천]?\s*원)?\s*[~–-]\s*)?(\d[\d,]*(?:\.\d+)?)\s*(만\s*원|천\s*원|원)(?:\s*(?:이하|미만|까지|안팎|정도|대))?/u;

export function matchesActivitySlot(start: string | null, slot: ActivitySlot, now = Date.now()) {
  if (slot === 'ANY') return true;
  const time = Date.parse(start ?? '');
  if (!Number.isFinite(time) || time < now) return false;
  const parts = localSlot.formatToParts(time);
  const weekend = ['Sat', 'Sun'].includes(parts.find(({ type }) => type === 'weekday')?.value ?? '');
  const hour = Number(parts.find(({ type }) => type === 'hour')?.value);
  switch (slot) {
    case 'WEEKEND': return weekend;
    case 'WEEKEND_AM': return weekend && hour < 12;
    case 'WEEKEND_PM': return weekend && hour >= 12;
    case 'WEEKDAY_AM': return !weekend && hour >= 6 && hour < 11;
    case 'WEEKDAY_LUNCH': return !weekend && hour >= 11 && hour < 14;
    case 'WEEKDAY_AFTERNOON': return !weekend && hour >= 14 && hour < 18;
    case 'WEEKDAY_PM': return !weekend && hour >= 18;
  }
}

export function readActivitySlot(query: string): ActivitySlot {
  if (/주말|토요일|일요일/u.test(query)) {
    if (/오전|아침/u.test(query)) return 'WEEKEND_AM';
    if (/점심|오후|저녁/u.test(query)) return 'WEEKEND_PM';
    return 'WEEKEND';
  }
  if (/오전|아침|수업\s*전(?!후)/u.test(query)) return 'WEEKDAY_AM';
  if (/점심/u.test(query)) return 'WEEKDAY_LUNCH';
  if (/오후|수업\s*후/u.test(query)) return 'WEEKDAY_AFTERNOON';
  if (/평일.*저녁|퇴근/u.test(query)) return 'WEEKDAY_PM';
  return 'ANY';
}

export function readBudget(query: string) {
  if (freeWords.test(query)) return 0;
  const cost = costWords.exec(query);
  if (!cost) return undefined;
  const amount = Math.round(Number(cost[1].replaceAll(',', '')) * (cost[2].startsWith('만') ? 10000 : cost[2].startsWith('천') ? 1000 : 1));
  const maximum = cost[0].endsWith('미만') ? Math.max(0, amount - 1) : amount;
  return maximum <= 2_000_000 ? maximum : undefined;
}

export function budgetLabel(budget: number) {
  return budget === 0 ? '무료' : money(budget) + ' 이하';
}

export function readActivityPlan(query: string) {
  const short = /공강|짧은|90\s*분\s*(?:이하|안에)/u.test(query);
  const topic = query.replace(slotWords, ' ').replace(freeWords, ' ').replace(costWords, ' ')
    .replace(/짧은|90\s*분\s*(?:이하|안에)|할\s*만한\s*활동|(?:^|\s)활동(?=$|\s)/gu, ' ');
  return { budget: readBudget(query), slot: readActivitySlot(query), short, topic };
}

export function matchesActivityRegion(candidate: string | null, region: string) {
  const key = activitySearchKey(region);
  if (!key) return true;
  return (candidate ?? '').split(/[\s,·/]+/u).some((part) => activitySearchKey(part) === key)
    || activitySearchKey(candidate ?? '') === key;
}

export function matchesFrequency(program: Program, frequency: ActivityFrequency) {
  if (frequency === 'ANY') return true;
  if (program.sessionCount == null) return false;
  return frequency === 'ONCE' ? program.sessionCount === 1 : program.sessionCount > 1;
}

export function nextSessionMinutes(program: Program) {
  const minutes = (Date.parse(program.nextEndsAt ?? '') - Date.parse(program.nextStartsAt ?? '')) / 60_000;
  return minutes > 0 && Number.isFinite(minutes) ? minutes : undefined;
}

export function matchesShortSession(program: Program) {
  const minutes = nextSessionMinutes(program);
  return minutes !== undefined && minutes <= shortSessionMinutes;
}
