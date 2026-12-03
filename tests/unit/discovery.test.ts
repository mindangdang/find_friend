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

test('구의 추천 후보가 한 명이면 넓은 생활권을 쓰고, 표시 필터로 기준을 낮추지 않는다', () => {
  const mapo = person('A', '마포구', 20);
  const other = person('B', '마포구', 65);
  expect(markersFor([mapo], [mapo], 2)[0].name).toBe('서울 서북 생활권');
  expect(markersFor([mapo, other], [mapo], 2)[0].name).toBe('마포구');
  expect(hasMapCoverage('마포구')).toBe(true);
  expect(hasMapCoverage('그 외 생활권')).toBe(false);
  expect(markersFor([person('C', '그 외 생활권', 45)], [person('C', '그 외 생활권', 45)], 1)).toEqual([]);
});

test('멀리서 겹치는 마커를 합치고 확대 시 분리한다', () => {
  const people = [person('A', '마포구', 20), person('B', '용산구', 35), person('C', '서초구', 55)];
  expect(markersFor(people, people, 0.15)).toHaveLength(1);
  const zoomed = markersFor(people, people, 2);
  expect(zoomed).toHaveLength(2);
  expect(zoomed.flatMap((marker) => marker.people)).toEqual(people);
});
