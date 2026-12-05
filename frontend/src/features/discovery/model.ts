import type { Person } from '@/lib/types';

export const timeFilters = [
  { value: 0, label: '전체' }, { value: 30, label: '30분 이내' },
  { value: 60, label: '60분 이내' }, { value: 90, label: '90분 이내' },
  { value: 120, label: '120분 이내' }, { value: 180, label: '180분 이내' },
] as const;

type Area = { name: string; x: number; y: number };
type Marker = Area & { people: Person[] };
export const mapCenter = { x: 437, y: 362 };
const zones = [
  { name: '서울 서북 생활권', x: 323, y: 340 },
  { name: '서울 서남 생활권', x: 280, y: 495 },
  { name: '서울 동북 생활권', x: 581, y: 286 },
  { name: '서울 동남 생활권', x: 685, y: 488 },
];

export function filterPeople(people: Person[], minutes: number) {
  return minutes ? people.filter((person) => person.minutes !== null && person.minutes <= minutes) : people;
}

export function hasMapCoverage(region: string) {
  return zones.some(({ name }) => name === region);
}

export function markersFor(visible: Person[], pixelsPerUnit: number, publicPoints?: { x: number; y: number }[]) {
  const positioned = zones.map((zone, index) => ({ ...zone, ...publicPoints?.[index] }));
  const areas = new Map<string, Marker>();
  for (const person of visible) {
    const area = positioned.find((region) => region.name === person.region);
    if (!area) continue;
    const existing = areas.get(area.name);
    if (existing) existing.people.push(person);
    else areas.set(area.name, { name: area.name, x: area.x, y: area.y, people: [person] });
  }

  const markers: Marker[] = [];
  for (const zone of positioned) {
    const area = areas.get(zone.name);
    if (!area) continue;
    const nearby = markers.find((marker) => Math.hypot(marker.x - area.x, marker.y - area.y) * pixelsPerUnit < 112);
    if (nearby) {
      nearby.name = nearby.name + ' 주변';
      nearby.people.push(...area.people);
    } else markers.push(area);
  }
  return markers;
}


export function clusterFaces(people: Person[]) {
  const byIntensity = [...people].sort((a, b) => (b.intent?.intensity ?? 0) - (a.intent?.intensity ?? 0));
  return byIntensity.slice(0, 3);
}

export const intentBubbleWidth = 108;
export const intentBubbleHeight = 28;
type MarkerPlacement = { x: number; y: number; width: number; height: number; intensity: number; story?: unknown };
type Box = { left: number; top: number; right: number; bottom: number };

function intersects(a: Box, b: Box) {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

export function placeIntentBubbles(markers: MarkerPlacement[], { width }: { width: number }) {
  const occupied = markers.map((marker) => ({
    left: marker.x - marker.width / 2 - 8, right: marker.x + marker.width / 2 + 8,
    top: marker.y - marker.height / 2 - 3, bottom: marker.y + marker.height / 2 + 4,
  }));
  const placed = new Set<MarkerPlacement>();
  for (const marker of [...markers].sort((a, b) => Number(Boolean(b.story)) - Number(Boolean(a.story)) || b.intensity - a.intensity)) {
    if (placed.size >= 3) break;
    if (!marker.story && marker.intensity < 2) continue;
    const bottom = marker.y - marker.height * .56;
    const box = { left: marker.x - intentBubbleWidth / 2, right: marker.x + intentBubbleWidth / 2,
      top: bottom - intentBubbleHeight, bottom };
    if (box.top < 52 || box.left < 2 || box.right > width - 2 || occupied.some((other) => intersects(box, other))) continue;
    placed.add(marker);
    occupied.push(box);
  }
  return placed;
}
