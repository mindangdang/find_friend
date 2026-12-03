import { expect, test } from '@jest/globals';
import { filterPeople, hasMapCoverage, markersFor } from '@/features/discovery/model';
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
