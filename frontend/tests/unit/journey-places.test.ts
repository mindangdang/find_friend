import { expect, test } from '@jest/globals';
import type { JourneyMemory } from '@/features/experiences/api';
import { journeyPlaceKey, journeyPlaces } from '@/features/experiences/journey-places';

const walk: JourneyMemory = {
  id: 'regular', kind: 'regular', title: '산책', activity: '산책', startsAt: '2026-12-01T10:00:00+09:00',
  place: '강변 공원', address: '서울 마포구 길 1', lat: 37.55, lon: 126.90,
  note: '함께 산책했어요.', revisit: true, canWrite: true, attendees: [],
};

test('one place groups both record types without changing order or copying existing records', () => {
  const lightning = { ...walk, id: 'lightning', kind: 'lightning' as const, address: '서울  마포구 길 1', lat: null, lon: null };
  const places = journeyPlaces([lightning, walk]);
  expect(places).toHaveLength(1);
  expect(places[0].meetings).toEqual([lightning, walk]);
  expect(places[0].meetings[1]).toBe(walk);
  expect(places[0].point).not.toBeNull();
});

test('only public Seoul coordinates produce a map pin', () => {
  const noPublicPlace = { ...walk, place: null, address: null };
  const outsideSeoul = { ...walk, id: 'outside', lat: 35.17, lon: 129.06 };
  expect(journeyPlaceKey(noPublicPlace)).toBeNull();
  expect(journeyPlaces([noPublicPlace, outsideSeoul])).toEqual([
    { key: walk.address, name: walk.place, point: null, meetings: [outsideSeoul] },
  ]);
});
