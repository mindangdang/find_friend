import { expect, test } from '@jest/globals';
import { daysLeft, parseSeoul, profileSchema, seoulInput } from '@/lib/format';

test('서울 시간 입력과 UTC 저장값을 왕복 변환한다', () => {
  const utc = '2026-12-03T00:30:00.000Z';
  expect(parseSeoul('2026-12-03 09:30')).toBe(utc);
  expect(seoulInput(new Date(utc))).toBe('2026-12-03 09:30');
  expect(parseSeoul('2026-02-30 12:00')).toBeNull();
  expect(parseSeoul('2026-12-03 24:00')).toBeNull();
});

test('첫 만남 마감 표시는 서버 시간에 따라 계산한다', () => {
  const deadline = '2026-12-17T00:00:00Z';
  expect(daysLeft(deadline, '2026-12-03T00:00:00Z')).toBe(14);
  expect(daysLeft(deadline, '2026-12-17T00:00:01Z')).toBe(0);
});

test('프로필 작성에서 닉네임과 관심사가 필수다', () => {
  const valid = { nickname: ' 지우 ', bio: '', gender: '미공개', interests: ['walk'] };
  expect(profileSchema.parse(valid).nickname).toBe('지우');
  expect(profileSchema.safeParse({ ...valid, interests: [] }).success).toBe(false);
  expect(profileSchema.safeParse({ ...valid, nickname: ' ' }).success).toBe(false);
});
