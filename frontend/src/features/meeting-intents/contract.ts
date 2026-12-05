import { z } from 'zod';
import { idSchema, timeSchema } from '@/infrastructure/supabase/contracts';

export const frequencyLabels = { undecided: '미정', once: '한 번', occasionally: '가끔', weekly: '매주', several_weekly: '주 여러 번' } as const;
export const conditionLabels = { unknown: '미정', flexible: '유연함', preferred: '선호', required: '필수' } as const;
export const purposeLabels = { friend: '친구 만들기', hobby: '취미', companion: '일상 동행', conversation: '대화', study: '공부', regular: '정기 메이트' } as const;
export const scopeLabels = { private: '나만 보기', new: '새로운 친구', met: '만났던 친구', all: '모두' } as const;
export const statusLabels = { active: '공개 중', draft: '임시 저장', paused: '일시 중지', expired: '만료' } as const;
export const reasonLabels = {
  same_activity: '같은 활동을 찾고 있어요.',
  related_activity: '함께할 수 있는 비슷한 활동을 찾고 있어요.',
  related_schedule: '비슷한 활동과 가능한 시간이 맞아요.',
  open_category: '이 범주의 다른 활동에도 열려 있어요.',
} as const;

const keys = <T extends Record<string, string>>(labels: T) => Object.keys(labels) as (keyof T & string)[];

const activityId = z.string().min(1).max(64);
const frequency = z.enum(keys(frequencyLabels));
const condition = z.enum(keys(conditionLabels));
const combination = z.enum(['all', 'any']);
const purpose = z.enum(keys(purposeLabels));
const duration = z.int().min(15).max(480);
export const term = z.union([z.strictObject({ id: activityId }),z.strictObject({ label: z.string().min(2).max(45) })]);
export const availabilitySlot = z.union([
  z.strictObject({ start: timeSchema, end: timeSchema }),
  z.strictObject({ weekday: z.int().min(1).max(7), startTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    endTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/) }),
]);
export const searchSchema = z.strictObject({
  activities: z.array(term).min(1).max(5), combination, purpose: purpose.optional(), method: z.literal('offline'),
  timezone: z.string().min(1).max(64), availability: z.array(availabilitySlot).max(6),
  scheduleCondition: condition, frequencyCondition: condition, frequency,
  allowSimilar: z.boolean(), openToCategory: z.boolean(),
  durationMinutes: duration.optional(), region: z.string().max(30).optional(),
  headcount: z.int().min(3).max(6).optional(), budgetMax: z.int().min(0).max(10000000).optional(), sameGender: z.boolean().optional(),
});

export const publicIntent = z.object({
  id: idSchema, title: z.string(), description: z.string(), activities: z.array(z.object({
    id: activityId.optional(), label: z.string(), custom: z.boolean(),
  })).min(1).max(5), combination, purpose, method: z.literal('offline'), frequency,
  scheduleCondition: condition, frequencyCondition: condition, region: z.string().nullable(), durationMinutes: duration.nullable(),
  minPeople: z.int().min(3).max(6), maxPeople: z.int().min(3).max(6), budgetMax: z.int().nonnegative().nullable(),
  intensity: z.union([z.literal(1),z.literal(2),z.literal(3)]), allowSimilar: z.boolean(), openToCategory: z.boolean(),
  startsAt: timeSchema, endsAt: timeSchema, reason: z.enum(keys(reasonLabels)).optional(),
});
export const ownIntent = publicIntent.extend({
  scope: z.enum(keys(scopeLabels)), status: z.enum(keys(statusLabels)), availability: z.array(availabilitySlot), timezone: z.string(),
  eventId: idSchema.nullable(), revision: z.int().positive(),
});
export const intentList = z.object({ now: timeSchema, intents: z.array(ownIntent).max(21) });

export const catalogSchema = z.object({
  categories: z.array(z.object({ id: activityId, label: z.string() })),
  activities: z.array(z.object({ id: activityId, label: z.string(), aliases: z.array(z.string()), tags: z.array(z.string()), category: activityId })),
  presets: z.array(z.object({ id: activityId, title: z.string(), activityIds: z.array(activityId), frequency: frequency.optional(),
    combination: combination.optional(), eventId: idSchema.optional() })),
  personalizedActivityIds: z.array(activityId).optional(), wishlistActivityIds: z.array(activityId).optional(),
  timelyActivityIds: z.array(activityId).optional(), nearbyActivityIds: z.array(activityId).optional(), recentActivityIds: z.array(activityId).optional(),
});
export const interpretedIntent = z.object({
  source: z.enum(['model', 'manual']),
  draft: z.object({
    activities: z.array(term).max(5), combination, purpose: purpose.nullable(), method: z.literal('offline').nullable(),
    timezone: z.string(), availability: z.array(availabilitySlot).max(6), frequency: frequency.nullable(),
    region: z.string().max(30).nullable(), durationMinutes: duration.nullable(), clarification: z.string().nullable(),
  }),
});
export type IntentSearch = z.infer<typeof searchSchema>;
export type IntentTerm = z.infer<typeof term>;
export type IntentAvailability = z.infer<typeof availabilitySlot>;
export type OwnIntent = z.infer<typeof ownIntent>;
export type PublicIntent = z.infer<typeof publicIntent>;
export type IntentCatalog = z.infer<typeof catalogSchema>;
export type InterpretedIntent = z.infer<typeof interpretedIntent>;

export function intentTimezone() {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Seoul';
}

export function emptySearch(): IntentSearch {
  return { activities: [], combination: 'all', method: 'offline', timezone: intentTimezone(), availability: [],
    scheduleCondition: 'unknown', frequencyCondition: 'unknown', frequency: 'undecided', allowSimilar: false, openToCategory: false };
}

export function activitySearchKey(value: string) {
  return value.normalize('NFKC').toLocaleLowerCase('ko').replace(/[\s_-]+/gu, '');
}

export function matchingActivities(catalog: IntentCatalog, input: string, category?: string) {
  const needle = activitySearchKey(input);
  const entries = catalog.activities.filter((item) => !category || item.category === category);
  if (!needle) return entries;
  const names = (item: typeof entries[number]) => [item.label, ...item.aliases].map(activitySearchKey);
  return entries.filter((item) => names(item).some((label) => label.includes(needle)))
    .sort((a, b) => Number(names(b).includes(needle)) - Number(names(a).includes(needle)));
}

export function termKey(value: IntentTerm) {
  return 'id' in value ? value.id : `custom:${activitySearchKey(value.label)}`;
}

export function appliedDraft(previous: IntentSearch, draft: InterpretedIntent['draft']): IntentSearch {
  return { ...previous, activities: draft.activities.length ? draft.activities : previous.activities,
    combination: draft.activities.length > 1 ? draft.combination : previous.combination, purpose: draft.purpose ?? previous.purpose,
    timezone: draft.availability.length ? draft.timezone : previous.timezone,
    availability: draft.availability.length ? draft.availability : previous.availability,
    scheduleCondition: draft.availability.length ? 'preferred' : previous.scheduleCondition,
    frequency: draft.frequency ?? previous.frequency,
    frequencyCondition: draft.frequency && draft.frequency !== 'undecided' ? 'preferred' : previous.frequencyCondition,
    region: draft.region ?? previous.region, durationMinutes: draft.durationMinutes ?? previous.durationMinutes };
}
