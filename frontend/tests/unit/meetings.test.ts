import { expect, test } from '@jest/globals';
import { meetingSchema } from '@/features/meetings/contract';
import { meetingActions } from '@/features/meetings/state';

const viewer = '10000000-0000-4000-8000-000000000001';
const group = '10000000-0000-4000-8000-000000000002';
const candidate = '10000000-0000-4000-8000-000000000003';
const startsAt = '2026-12-03T09:00:00Z';
const now = '2026-12-03T08:55:00Z';
const sample = {
  id: viewer, groupId: group, groupName: '커피', proposer: viewer, title: '첫 약속', place: '카페', address: '서울',
  lat: 37.55, lon: 126.91, startsAt, status: 'FUNDING', version: 1, amount: 5000, closedAt: null,
  checkinOpensAt: '2026-12-03T08:45:00Z', checkinClosesAt: '2026-12-03T10:00:00Z', cancelUntil: null,
  canCheckIn: false, now, candidates: [{ id: candidate, startsAt, votes: 3, voted: true, eligible: true }],
  participants: [], myDeposit: null, activeMembers: 3, minAttendance: 3, heldCount: 2,
  payUntil: startsAt, fundingOpen: true, selectedCandidateId: candidate,
};

test('체크인 시간 범위에 들어와도 서버에서 예치 가능하면 예치 동작을 유지한다', () => {
  const meeting = meetingSchema.parse(sample);
  expect(meetingActions(meeting, viewer)).toMatchObject({ canDeposit: true, checkin: false, canEdit: true });
  expect(meetingActions({ ...meeting, fundingOpen: false, now: startsAt }, viewer)).toMatchObject({ canDeposit: false, canEdit: false });
});

test('동의 후 보증금을 예치한 사용자만 확정 약속에서 체크인 화면으로 이동한다', () => {
  const confirmed = { ...sample, status: 'CONFIRMED', myDeposit: 'HELD' };
  expect(meetingActions(meetingSchema.parse(confirmed), viewer)).toMatchObject({ canDeposit: false, checkin: true });
  expect(meetingActions(meetingSchema.parse({ ...confirmed, myDeposit: 'REFUNDED' }), viewer).checkin).toBe(false);
  expect(meetingSchema.safeParse({ ...sample, status: 'LOCKED' }).success).toBe(false);
  expect(meetingSchema.safeParse({ ...sample, fundingOpen: 'true' }).success).toBe(false);
});
