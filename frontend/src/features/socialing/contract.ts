import { z } from 'zod';

export const activities = {
  boardgame: '보드게임', doubles: '배드민턴·테니스 복식', bowling: '볼링', escape: '방탈출',
  food: '맛집 탐방', running: '러닝', hiking: '등산', exhibit: '전시 관람', cafe: '카페',
  study: '독서·스터디', career: '직무 교류', social: '가벼운 친목',
} as const;
export const purposes = { friend: '친목', hobby: '취미', exercise: '운동', study: '공부', dating: '연애' } as const;
export const districts = [
  '종로구', '중구', '용산구', '성동구', '광진구', '동대문구', '중랑구', '성북구', '강북구', '도봉구',
  '노원구', '은평구', '서대문구', '마포구', '양천구', '강서구', '구로구', '금천구', '영등포구', '동작구',
  '관악구', '서초구', '강남구', '송파구', '강동구',
] as const;
export const formats = {
  '2+2': '파트너 두 팀',
  '2+1+1': '파트너 한 팀과 개인 두 명',
  '1+1+1+1': '개인 네 명',
} as const;
export type ActivityKey = keyof typeof activities;

export const inviteToken = z.string().regex(/^[a-f0-9]{64}$/);
export const unitSchema = z.object({
  id: z.uuid(), paired: z.boolean(), linkInvite: z.boolean(), owner: z.boolean(), version: z.number(),
  activity: z.enum(Object.keys(activities) as [ActivityKey, ...ActivityKey[]]),
  district: z.enum(districts), purpose: z.enum(Object.keys(purposes) as [keyof typeof purposes, ...(keyof typeof purposes)[]]),
  expiresAt: z.string(), confirmed: z.boolean(), peerConfirmed: z.boolean(),
  state: z.enum(['PENDING', 'ACCEPTED', 'WAITING', 'MATCHED', 'DECLINED', 'CANCELLED', 'EXPIRED']),
  token: inviteToken.nullish(),
});
export type SocialingUnit = z.infer<typeof unitSchema>;
export const socialingMatch = z.object({
  activity: z.string(), district: z.string(), minutes: z.number(), quorum: z.number(), composition: z.enum(['2+2', '2+1+1', '1+1+1+1']),
  windows: z.array(z.object({ start: z.string(), end: z.string() })), budget: z.number(),
});
type Slot = { start: string; end: string };
export type Conditions = Pick<SocialingUnit, 'activity' | 'district' | 'purpose'>;
export type MatchConsent = {
  windows: Slot[]; formats: (keyof typeof formats)[]; genders: string[]; budget: number; consent: boolean;
};

export function seoulDays(now: number) {
  return Array.from({ length: 14 }, (_, index) =>
    new Date(now + (index + 1) * 86_400_000 + 9 * 3_600_000).toISOString().slice(0, 10));
}

export function seoulWindow(date: string, hour: number): Slot {
  const start = Date.parse(date + 'T' + String(hour).padStart(2, '0') + ':00:00+09:00');
  return { start: new Date(start).toISOString(), end: new Date(start + 3 * 3_600_000).toISOString() };
}

export const seoulTime = (value: string, date = true) => new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul', ...(date ? { month: 'numeric', day: 'numeric', weekday: 'short' } : {}),
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
}).format(new Date(value));
