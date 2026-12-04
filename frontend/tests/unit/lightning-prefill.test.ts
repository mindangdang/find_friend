import { expect, test } from '@jest/globals';
import { lightningPrefill } from '@/features/lightning-meetings/prefill';

const now = Date.parse('2026-12-04T03:00:00Z');
const at = (offset: number) => new Date(now + offset * 60_000).toISOString();
const intent = (activity: string, from: number, to: number) => ({ activity, startsAt: at(from), endsAt: at(to) });

test('한 친구 또는 활동이 일치하는 친구들의 공통 시간과 활동을 반영한다', () => {
  expect(lightningPrefill([intent('coffee', 0, 60)], now)).toMatchObject({
    activity: 'coffee', startsAt: new Date(at(20)),
  });
  expect(lightningPrefill([intent('run', 5, 80), intent('run', 35, 50)], now)).toMatchObject({
    activity: 'run', startsAt: new Date(at(35)),
  });
});

test('충돌하는 선택지를 임의로 고르지 않으며 만료된 의사는 제외한다', () => {
  expect(lightningPrefill([intent('coffee', 0, 25), intent('run', 30, 55)], now)).toEqual({
    conflictingActivities: true, conflictingTimes: true, activity: undefined, startsAt: undefined,
  });
  expect(lightningPrefill([intent('coffee', -50, -5), intent('meet', 0, 10)], now)).toEqual({
    conflictingActivities: false, conflictingTimes: false, activity: undefined, startsAt: undefined,
  });
});
