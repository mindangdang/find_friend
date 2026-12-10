import { z } from 'zod';

export const programId = z.uuid();
const optionalText = z.string().nullable();
const state = z.enum(['OFFERED', 'WAITING_TERMS', 'PAYMENT_PENDING', 'CONFIRMED', 'CANCELLED', 'EXPIRED', 'APPROVAL_PENDING', 'REJECTED']);
const payment = z.enum(['NONE', 'COLLECTED', 'REFUND_PENDING', 'REFUNDED']);
export const formats = ['TRIAL', 'EXISTING', 'NEW_COHORT', 'DROP_IN', 'FOLLOWUP'] as const;
export const admissions = ['IMMEDIATE', 'APPROVAL', 'PAYMENT', 'APPROVAL_PAYMENT', 'AFTER_TRIAL', 'INVITE'] as const;
export const formatLabel: Record<typeof formats[number], string> = {
  TRIAL: '한 번 체험', EXISTING: '기존 정기 모임', NEW_COHORT: '새 기수', DROP_IN: '원데이', FOLLOWUP: '후속 반',
};
export const admissionLabel: Record<typeof admissions[number], string> = {
  IMMEDIATE: '즉시 신청', APPROVAL: '운영자 승인', PAYMENT: '결제 확인', APPROVAL_PAYMENT: '운영자 승인 후 결제 확인',
  AFTER_TRIAL: '체험 후 제안', INVITE: '초대 전용',
};
export const programSummary = z.object({
  currentMembers: z.number(), applicants: z.number(), confirmed: z.number(), attended: z.number(), active30: z.number(),
  endedBookings: z.number(), attendedBookings: z.number(),
  ageDistribution: z.array(z.string()).nullish(), genderDistribution: z.array(z.string()).nullish(),
});
const attendance = z.enum(['HOST', 'SELF']);
export const programCard = z.object({
  id: programId, title: z.string(), kind: z.enum(['TRIAL', 'SEASON']),
  status: z.enum(['DRAFT', 'RECRUITING', 'CLOSED', 'COMPLETED', 'CANCELLED']),
  format: z.enum(formats), admission: z.enum(admissions), partnerName: optionalText, partnerId: programId.nullable(),
  partnerKind: z.enum(['FACILITY', 'HOST']).nullish(), nextStartsAt: optionalText.optional(),
  nextEndsAt: optionalText.optional(), additionalCosts: optionalText.optional(), sessionCount: z.number().int().nonnegative().optional(),
  activity: z.string(), region: z.string(), beginner: z.boolean().optional(), price: z.number(), fixture: z.boolean(),
  opensAt: z.string(), closesAt: z.string(), startsAt: optionalText, available: z.boolean(),
});
export const person = z.object({ id: programId, nickname: z.string(), selected: z.boolean(), mutual: z.boolean() });
export const programDetail = programCard.extend({
  partnerIntroduction: optionalText,
  description: z.string(), venue: z.string(), instructor: z.string(), host: z.string(), difficulty: z.string(),
  requirements: z.string(), policy: z.string(), safety: z.string(), minimum: z.number(), capacity: z.number(),
  version: z.number(), source: programId.nullable(), announcement: z.string(), paymentNotice: optionalText,
  membership: z.object({
    state, payment, preview: z.boolean(), agreed: z.boolean().nullable(), holdUntil: optionalText, dependency: z.boolean().nullable(),
  }).nullable(),
  sessions: z.array(z.object({
    id: programId, startsAt: z.string(), endsAt: z.string(), agenda: z.string(), attendance: attendance.nullable(), ended: z.boolean(),
    started: z.boolean().optional(), checkInOpen: z.boolean(),
  })),
  people: z.array(person.extend({ photo: optionalText, bio: optionalText })),
});
export const programMember = programCard.extend({ membershipState: state });
export const feedback = z.object({ activity: z.number(), group_score: z.number(), would_return_alone: z.boolean() });
export const modes = ['INDEPENDENT', 'PREFERRED', 'REQUIRED'] as const;
export const styles = ['ACTIVITY', 'CASUAL', 'CONTINUE'] as const;
export const afterSession = z.object({
  id: programId, people: z.array(person), feedback: feedback.nullable(),
  preference: z.object({
    activity: z.string(), available_from: z.string(), available_to: z.string(), budget: z.number(),
    style: z.enum(styles), mode: z.enum(modes), partner: programId.nullable(),
  }).nullable(),
});
export const dashboard = programDetail.extend({
  cost: z.number().nullable(), experiment: z.enum(['A', 'B', 'C']).nullable(),
  operatorRole: z.enum(['PLATFORM', 'ADMIN', 'OPERATOR', 'INSTRUCTOR']),
  roster: z.array(z.object({ id: programId, nickname: z.string(), state, payment,
    attendance: z.record(programId, attendance) })),
  demand: z.array(z.object({ id: programId, nickname: z.string(), region: optionalText, activity: z.string(), from: z.string(),
    to: z.string(), budget: z.number(), mode: z.enum(modes), partner: programId.nullable() })),
  metrics: z.object({ members: z.number(), paid: z.number(), attended: z.number(), paidAndAttended: z.number(), feedback: z.number(),
    activityScore: z.number().nullable(), groupScore: z.number().nullable(), wouldReturnAlone: z.number(),
    paidFollowup: z.number(), independentRetries: z.number(), collectedAmount: z.number(), refundedAmount: z.number(), net: z.number() }).nullable(),
  audit: z.array(z.object({ event: z.string(), at: z.string() })),
});
export type Program = z.infer<typeof programCard>;
export type ProgramDetail = z.infer<typeof programDetail>;
export type AfterSession = z.infer<typeof afterSession>;
export type Dashboard = z.infer<typeof dashboard>;

export const operationsHref = (id: string) => ({ pathname: '/experience-operations/[id]' as const, params: { id } });
export const experienceHref = (id: string, source?: 'share') => ({ pathname: '/experiences/[id]' as const, params: { id, source } });
export function experienceReturnHref(params: { experience?: string; source?: string }) {
  const id = programId.safeParse(params.experience).data;
  return id ? experienceHref(id, params.source === 'share' ? 'share' : undefined) : undefined;
}
export const money = (amount: number) => amount ? new Intl.NumberFormat('ko-KR').format(amount) + '원' : '무료';
const scheduleFormat = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul', month: 'long', day: 'numeric', weekday: 'short', hour: 'numeric', minute: '2-digit',
});
export const sessionTime = (time: string) => scheduleFormat.format(new Date(time));
export const memberLabel: Record<z.infer<typeof state>, string> = {
  OFFERED: '후속 반 제안', WAITING_TERMS: '참가 조건 확인 대기', PAYMENT_PENDING: '결제 확인 대기',
  CONFIRMED: '참가 확정', CANCELLED: '참가 취소', EXPIRED: '예약 만료',
  APPROVAL_PENDING: '운영자 승인 대기', REJECTED: '참가 불가',
};
export const paymentLabel: Record<z.infer<typeof payment>, string> = {
  NONE: '결제 기록 없음', COLLECTED: '결제 확인', REFUND_PENDING: '환불 확인 대기', REFUNDED: '환불 확인 완료',
};
