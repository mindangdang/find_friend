import { z } from 'zod';

const seoul = 'Asia/Seoul';

export function dateLabel(value: string | null) {
  return value ? new Intl.DateTimeFormat('ko-KR', { timeZone: seoul, month: 'long', day: 'numeric', weekday: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(value)) : '일정 조율 중';
}

export function timeLabel(value: string) {
  return new Intl.DateTimeFormat('ko-KR', { timeZone: seoul, hour: 'numeric', minute: '2-digit' }).format(new Date(value));
}

export function daysLeft(deadline: string | null, now: string | undefined) {
  if (!deadline) return null;
  return Math.max(0, Math.ceil((Date.parse(deadline) - (now ? Date.parse(now) : Date.now())) / 86400000));
}

export function won(amount: number) {
  return new Intl.NumberFormat('ko-KR').format(amount) + '원';
}

export function seoulInput(date: Date) {
  return new Date(date.getTime() + 9 * 3600000).toISOString().slice(0, 16).replace('T', ' ');
}

export function parseSeoul(value: string) {
  const normalized = value.trim().replace(' ', 'T');
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(normalized)) return null;
  const timestamp = new Date(normalized + ':00+09:00');
  return Number.isFinite(timestamp.getTime()) && seoulInput(timestamp).replace(' ', 'T') === normalized ? timestamp.toISOString() : null;
}

export const profileSchema = z.object({
  nickname: z.string().trim().min(1).max(24), bio: z.string().trim().max(300),
  gender: z.enum(['미공개', '여성', '남성', '기타']), interests: z.array(z.string()).min(1).max(10),
});

export const groupLabels = { FORMING: '모집 중', ACTIVE: '활동 중', MEETING_SCHEDULED: '약속 확정', VERIFIED: '만남 인증', EXPIRED: '기간 만료', DISBANDED: '해체됨' };
export const meetingLabels = { VOTING: '일정 투표', FUNDING: '보증금 예치 중', CONFIRMED: '약속 확정', VERIFIED: '만남 인증', CLOSED: '종료', CANCELLED: '취소' };
export const depositLabels = { UNPAID: '미납', PAYMENT_PENDING: '결제 처리 중', HELD: '예치 완료', REFUND_PENDING: '환불 처리 중', REFUNDED: '환불 완료', UNDER_REVIEW: '심사 중', FORFEITED: '몰수', FAILED: '결제 실패' };
export const participantLabels = { ATTENDING: '체크인 대기', CHECKED_IN: '체크인 완료', CANCELLED: '불참', REVIEW: '인증 재확인 필요', NO_SHOW: '불참' };
