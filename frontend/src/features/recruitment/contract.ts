import { z } from 'zod';
import { frequencyLabels, publicIntent, searchSchema } from '@/features/meeting-intents/contract';
import { trustSchema } from '@/features/social-profile/contract';
import { idSchema, timeSchema } from '@/infrastructure/supabase/contracts';
import { personCard } from '@/lib/app-contract';

export const recruitmentStatus = z.enum(['CLOSED', 'OPEN', 'PAUSED']);
export const qualification = z.enum(['eligible', 'checking', 'unavailable', 'closed']);
export const frequency = z.enum(Object.keys(frequencyLabels) as (keyof typeof frequencyLabels)[]);
const activityId = z.string().min(1).max(64);
const group = z.object({ groupId: idSchema });
const target = group.extend({ criteria: searchSchema.optional() });
const application = z.object({ applicationId: idSchema });
export const statusLabels = {
  PENDING: '검토 대기', APPROVED: '초대 수락 대기', DECLINED: '이번 신청이 마무리됐어요',
  WITHDRAWN: '철회한 신청', EXPIRED: '신청 기간 종료', JOINED: '가입 완료', INVALIDATED: '신청 종료',
} as const;

export const cardSchema = z.object({
  id: idSchema, name: z.string(), description: z.string(), activityIds: z.array(activityId),
  activityLabels: z.array(z.string()), activityTitle: z.string().nullable().optional(), area: z.string().nullable(),
  frequency: frequency.nullable(), memberCount: z.int(), slots: z.int(), hasMet: z.boolean(),
  meetingCount: z.int(), ageRange: z.string().nullable(), reasons: z.array(z.string()), status: recruitmentStatus,
});
export const applicationSchema = z.object({
  id: idSchema, groupId: idSchema, groupName: z.string(), status: z.enum(Object.keys(statusLabels) as (keyof typeof statusLabels)[]),
  createdAt: timeSchema, expiresAt: timeSchema, inviteId: idSchema.nullable(), message: z.string().nullable(),
  applicant: personCard.nullable(), qualification: qualification.nullable(),
  intents: z.array(publicIntent.pick({ id: true, title: true, activities: true })).default([]),
  lifestyle: z.array(z.object({ key: z.string(), value: z.string(), common: z.boolean() })).default([]),
  wishlist: z.array(z.object({ id: idSchema, title: z.string() })).default([]),
  trust: trustSchema.nullish(),
});
const settings = group.extend({
  status: recruitmentStatus, activityIds: z.array(activityId).max(5), area: z.string().trim().max(30).nullable(), frequency: frequency.nullable(),
});
export const requests = {
  list: z.object({ criteria: searchSchema.optional(), cursor: z.string().optional(), limit: z.int().min(1).max(20) }),
  detail: target, refresh: target.extend({ applicationId: idSchema.optional() }), mine: z.strictObject({}), summary: z.strictObject({}), manage: group, consent: group.extend({ agreed: z.boolean() }),
  settings, apply: target.extend({ intentId: idSchema.optional(), message: z.string().trim().max(120).optional() }),
  withdraw: application, review: application.extend({ decision: z.enum(['approve', 'decline']) }),
};
export const responses = {
  list: z.object({ groups: z.array(cardSchema), nextCursor: z.string().nullable(), checking: z.boolean() }),
  detail: z.object({ group: cardSchema.nullable(), state: qualification, application: applicationSchema.nullable() }),
  refresh: z.object({ state: qualification }),
  mine: z.array(applicationSchema), summary: z.object({ pending: z.int().nonnegative(), openGroupIds: z.array(idSchema) }),
  manage: z.object({ canManage: z.boolean(), consent: z.boolean(), consentCount: z.int(), memberCount: z.int(),
    status: recruitmentStatus, activityIds: z.array(activityId), area: z.string().nullable(), frequency: frequency.nullable(),
    applications: z.array(applicationSchema) }),
  consent: z.object({ id: idSchema }), settings: z.object({ id: idSchema }),
  apply: applicationSchema, withdraw: applicationSchema, review: applicationSchema,
};

export type RecruitmentCard = z.infer<typeof cardSchema>;
export type Application = z.infer<typeof applicationSchema>;
export type RecruitmentSettings = z.infer<typeof responses.manage>;

export function routeCriteria(value?: string) {
  if (!value || value.length > 4000) return undefined;
  try {
    const result = searchSchema.safeParse(JSON.parse(value));
    return result.success ? result.data : undefined;
  } catch {
    return undefined;
  }
}
