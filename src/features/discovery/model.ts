import type { Person } from '@/lib/types';
import { districts } from './seoul-boundaries';

export const timeFilters = [
  { value: 0, label: '전체' }, { value: 30, label: '30분 이내' },
  { value: 60, label: '60분 이내' }, { value: 90, label: '90분 이내' },
] as const;

type Area = { name: string; x: number; y: number };
type Marker = Area & { people: Person[] };
export const mapCenter = { x: 437, y: 362 };
const zones = [
  { name: '서울 서북 생활권', x: 323, y: 340, districts: ['은평구', '마포구', '서대문구', '종로구', '중구', '용산구'] },
  { name: '서울 서남 생활권', x: 280, y: 495, districts: ['강서구', '양천구', '구로구', '금천구', '영등포구', '관악구', '동작구'] },
  { name: '서울 동북 생활권', x: 581, y: 286, districts: ['성북구', '강북구', '도봉구', '노원구', '중랑구', '동대문구', '성동구', '광진구'] },
  { name: '서울 동남 생활권', x: 685, y: 488, districts: ['서초구', '강남구', '송파구', '강동구'] },
];

export function filterPeople(people: Person[], minutes: number) {
  return minutes ? people.filter((person) => person.minutes <= minutes) : people;
}

export function hasMapCoverage(region: string) {
  return districts.some(({ name }) => name === region);
}

export function markersFor(all: Person[], visible: Person[], pixelsPerUnit: number) {
  const cohorts = new Map<string, number>();
  for (const person of all) cohorts.set(person.region, (cohorts.get(person.region) ?? 0) + 1);

  const areas = new Map<string, Marker>();
  for (const person of visible) {
    const district = districts.find(({ name }) => name === person.region);
    const zone = zones.find((region) => region.districts.includes(person.region));
    const area = district && (cohorts.get(person.region) ?? 0) >= 2 ? district : zone;
    if (!area) continue;
    const existing = areas.get(area.name);
    if (existing) existing.people.push(person);
    else areas.set(area.name, { name: area.name, x: area.x, y: area.y, people: [person] });
  }

  const markers: Marker[] = [];
  for (const area of areas.values()) {
    const nearby = markers.find((marker) => Math.hypot(marker.x - area.x, marker.y - area.y) * pixelsPerUnit < 62);
    if (nearby) {
      nearby.name = nearby.name + ' 주변';
      nearby.people.push(...area.people);
    } else markers.push(area);
  }
  return markers;
}
