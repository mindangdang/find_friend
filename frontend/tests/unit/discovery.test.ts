import { expect, test } from '@jest/globals';
import { clusterFaces, filterPeople, hasMapCoverage, markersFor, placeIntentBubbles } from '@/features/discovery/model';
import { matchingActivityPrograms, rankLocalPrograms, searchIntent } from '@/features/discovery/search';
import { matchesActivityRegion, matchesActivitySlot, matchesFrequency, matchesShortSession, readBudget } from '@/features/experience-programs/availability';
import { programCard, type Program } from '@/features/experience-programs/contract';
import type { Person } from '@/lib/types';

function person(id: string, region: string, minutes: number): Person {
  return { id, nickname: id, region, minutes, age: 27, photo: '', bio: '', verified: true, interests: [], commonInterests: [] };
}

test('이동 시간 필터는 경계값을 포함하고 화면에 표시되는 후보의 순서를 보존한다', () => {
  const people = [person('A', '마포구', 30), person('B', '서대문구', 60), person('C', '용산구', 90)];
  expect(filterPeople(people, 30)).toEqual(people.slice(0, 1));
  expect(filterPeople(people, 60)).toEqual(people.slice(0, 2));
  expect(filterPeople(people, 90)).toEqual(people);
  expect(filterPeople(people, 0)).toEqual(people);
});

test('한 명일 때와 여러 명일 때 동일한 공개 생활권 중심을 사용한다', () => {
  const zone = '서울 서북 생활권';
  const first = person('A', zone, 30);
  const others = [first, person('B', zone, 60)];
  const [single] = markersFor([first], 2);
  const [grouped] = markersFor(others, 2);
  expect(single).toMatchObject({ name: zone, x: grouped.x, y: grouped.y });
  expect(grouped.people).toEqual(others);
  expect(hasMapCoverage(zone)).toBe(true);
  expect(hasMapCoverage('마포구')).toBe(false);
  expect(markersFor([person('C', '그 외 생활권', 60)], 1)).toEqual([]);
});

test('멀리서 겹치는 생활권 마커를 합치고 확대 시 분리한다', () => {
  const people = [person('A', '서울 서북 생활권', 30), person('B', '서울 동남 생활권', 60)];
  expect(markersFor(people, 0.15)).toHaveLength(1);
  const zoomed = markersFor(people, 2);
  expect(zoomed).toHaveLength(2);
  expect(zoomed.flatMap((marker) => marker.people)).toEqual(people);
});

test('클러스터에 희망 강도가 높은 얼굴부터 표시하고 동점에서는 추천 순서를 따른다', () => {
  const base = person('D', '서울 서북 생활권', 30);
  const intent = { activity: 'coffee' as const, startsAt: '2026-12-04T03:00:00Z', endsAt: '2026-12-04T04:00:00Z' };
  const visible: Person[] = [
    base, { ...base, id: 'A', intent: { ...intent, intensity: 2 } },
    { ...base, id: 'B', intent: { ...intent, intensity: 3 } },
    { ...base, id: 'C', intent: { ...intent, intensity: 3 } },
  ];
  expect(clusterFaces(visible).map(({ id }) => id)).toEqual(['B', 'C', 'A']);
  expect(visible.map(({ id }) => id)).toEqual(['D', 'A', 'B', 'C']);
});

test('말풍선은 작은 화면에서 옆 마커와 화면 경계를 피한다', () => {
  const running = { x: 115, y: 170, width: 106, height: 66, intensity: 2 };
  const neighbor = { x: 132, y: 93, width: 106, height: 56, intensity: 0 };
  const walking = { x: 249, y: 178, width: 76, height: 76, intensity: 3 };
  expect([...placeIntentBubbles([running, walking], { width: 320 })]).toEqual([walking, running]);
  expect([...placeIntentBubbles([running, neighbor, walking], { width: 320 })]).toEqual([walking]);
  expect(placeIntentBubbles([{ ...running, x: 22 }, { ...walking, y: 85 }], { width: 320 }).size).toBe(0);
});

test('자연어 검색은 참가비·공강 조건을 활동 이름과 분리한다', () => {
  expect(searchIntent('공강에 무료 활동')).toMatchObject({ topic: '', budget: 0, short: true, slot: 'ANY' });
  expect(searchIntent('평일 점심에 1만 원 미만 산책')).toMatchObject({ topic: '산책', budget: 9999, short: false, slot: 'WEEKDAY_LUNCH' });
  expect(searchIntent('수업 후에는 배드민턴')).toMatchObject({ topic: '배드민턴', slot: 'WEEKDAY_AFTERNOON' });
  expect(searchIntent('주말에 할 만한 활동')).toMatchObject({ topic: '', when: 'weekend' });
  expect(readBudget('1.5만원 이하')).toBe(15000);
  expect(readBudget('12,500원까지')).toBe(12500);
  expect(readBudget('3천원~1만원')).toBe(10000);
  expect(readBudget('0원')).toBe(0);
  expect(readBudget('2,000,001원')).toBeUndefined();
});

test('평일 시간 경계는 서울 시각으로 나누고 이미 지난 회차와 주말을 제외한다', () => {
  const now = Date.parse('2026-12-07T05:00:00+09:00');
  expect(matchesActivitySlot('2026-12-07T10:59:00+09:00', 'WEEKDAY_AM', now)).toBe(true);
  expect(matchesActivitySlot('2026-12-07T02:00:00Z', 'WEEKDAY_AM', now)).toBe(false);
  expect(matchesActivitySlot('2026-12-07T02:00:00Z', 'WEEKDAY_LUNCH', now)).toBe(true);
  expect(matchesActivitySlot('2026-12-07T14:00:00+09:00', 'WEEKDAY_LUNCH', now)).toBe(false);
  expect(matchesActivitySlot('2026-12-07T14:00:00+09:00', 'WEEKDAY_AFTERNOON', now)).toBe(true);
  expect(matchesActivitySlot('2026-12-07T18:00:00+09:00', 'WEEKDAY_AFTERNOON', now)).toBe(false);
  expect(matchesActivitySlot('2026-12-07T18:00:00+09:00', 'WEEKDAY_PM', now)).toBe(true);
  expect(matchesActivitySlot('2026-12-12T11:00:00+09:00', 'WEEKDAY_LUNCH', now)).toBe(false);
  expect(matchesActivitySlot('2026-12-12T11:00:00+09:00', 'WEEKEND_AM', now)).toBe(true);
  expect(matchesActivitySlot('2026-12-07T11:00:00+09:00', 'WEEKDAY_LUNCH', Date.parse('2026-12-07T11:01:00+09:00'))).toBe(false);
  expect(matchesActivitySlot(null, 'WEEKDAY_AM', now)).toBe(false);
});

test('공개 생활권과 검증된 회차 정보만 조건 탐색에 사용한다', () => {
  const previous = programCard.parse({ id: '10000000-0000-4000-8000-000000000001', title: '산책', activity: 'walk', kind: 'TRIAL',
    status: 'RECRUITING', format: 'DROP_IN', admission: 'IMMEDIATE', partnerName: null, partnerId: null, region: '서울 마포구',
    price: 0, fixture: false, opensAt: '2026-12-06T00:00:00Z', closesAt: '2026-12-07T05:00:00Z', startsAt: '2026-12-07T06:00:00Z', available: true });
  const start = '2026-12-07T06:00:00Z';
  expect(matchesActivityRegion(previous.region, '마포구')).toBe(true);
  expect(matchesActivityRegion(previous.region, '인천 마포구')).toBe(false);
  expect(matchesActivityRegion(null, '')).toBe(true);
  expect(matchesShortSession(previous)).toBe(false);
  expect(matchesShortSession({ ...previous, nextStartsAt: start, nextEndsAt: '2026-12-07T07:30:00Z' })).toBe(true);
  expect(matchesShortSession({ ...previous, nextStartsAt: start, nextEndsAt: '2026-12-07T07:31:00Z' })).toBe(false);
  expect(matchesFrequency(previous, 'ONCE')).toBe(false);
  expect(matchesFrequency({ ...previous, sessionCount: 1 }, 'ONCE')).toBe(true);
  expect(matchesFrequency({ ...previous, sessionCount: 2 }, 'RECURRING')).toBe(true);
});


test('활동 순위는 동점 순서를 보존하고 전체 검색에서 지난 활동을 뒤에 둔다', () => {
  const now = Date.parse('2026-12-07T06:00:00Z');
  const program = programCard.parse({ id: '10000000-0000-4000-8000-000000000001', title: '산책', activity: 'walk', kind: 'TRIAL',
    status: 'RECRUITING', format: 'DROP_IN', admission: 'IMMEDIATE', partnerName: null, partnerId: null, region: '마포구',
    price: 0, fixture: false, opensAt: '2026-12-06T00:00:00Z', closesAt: '2026-12-07T05:00:00Z',
    startsAt: new Date(now).toISOString(), available: true });
  const tied = { ...program, title: '두 번째 산책' };
  const otherDistrict = { ...program, region: '용산구' };
  const noInterest = { ...program, activity: 'exhibition' };
  const past = { ...program, nextStartsAt: new Date(now - 1).toISOString() };
  const invalid = { ...program, nextStartsAt: 'invalid' };
  const unavailable = { ...program, available: false };
  const rows: Program[] = [otherDistrict, past, invalid, unavailable, noInterest, program, tied];
  expect(rankLocalPrograms(rows, '마포구', ['walk'], now)).toEqual([program, tied, noInterest, otherDistrict]);
  const future = { ...program, startsAt: '2099-01-01T00:00:00Z' };
  expect(matchingActivityPrograms([past, program, future, unavailable], new Map(), { key: '', activityIds: new Set() },
    { when: 'any', slot: 'ANY', short: false, region: '마포구' })).toEqual([future, past, program, unavailable]);
});
