import type { JourneyMemory } from './api';

export function journeyPlaceKey(item: JourneyMemory) {
  return item.place ? (item.address || item.place).trim().replace(/\s+/g, ' ') : null;
}

function seoulPoint(item: JourneyMemory) {
  const { lat, lon } = item;
  if (lat === null || lon === null || lat < 37.42 || lat > 37.71 || lon < 126.75 || lon > 127.19) return null;
  return { x: ((lon - 126.75) / 0.44) * 875 + 40, y: ((37.71 - lat) / 0.29) * 660 + 40 };
}

export function journeyPlaces(meetings: JourneyMemory[]) {
  const places = new Map<string, {
    key: string; name: string; point: ReturnType<typeof seoulPoint>; meetings: JourneyMemory[];
  }>();
  for (const item of meetings) {
    const key = journeyPlaceKey(item);
    if (!key || !item.place) continue;
    const existing = places.get(key);
    if (existing) {
      existing.meetings.push(item);
      existing.point ??= seoulPoint(item);
    } else {
      places.set(key, { key, name: item.place, point: seoulPoint(item), meetings: [item] });
    }
  }
  return [...places.values()];
}
