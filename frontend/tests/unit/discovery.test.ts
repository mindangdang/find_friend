import { expect, test } from '@jest/globals';
import { clusterFaces, filterPeople, hasMapCoverage, markersFor, placeIntentBubbles } from '@/features/discovery/model';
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
