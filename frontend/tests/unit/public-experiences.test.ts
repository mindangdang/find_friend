import { expect, test } from '@jest/globals';
import { marketFilters, marketPublicCatalog, marketReturnHref, marketSharePath, type MarketFilters } from '@/features/market-experiments/contract';

test('공유와 가입 복귀는 초기 탐색 조건만 전달한다', () => {
  const incoming = { market: '1', region: 'seoul-northwest', activity: 'coffee', slot: 'weekend',
    cohort: 'B', returnTo: '//other.example', address: 'test address' };
  const filters = { region: 'seoul-northwest', activity: 'coffee', slot: 'weekend' };
  expect(marketReturnHref(incoming)).toEqual({ pathname: '/try-together', params: filters });
  expect(marketSharePath(incoming as MarketFilters)).toBe('/try-together?region=seoul-northwest&activity=coffee&slot=weekend');
  expect(marketReturnHref({ ...incoming, market: ['1'] })).toBeUndefined();
  expect(marketReturnHref({ returnTo: '/try-together' })).toBeUndefined();
});

test('생활권과 시간대 밖의 값, 중복 및 자유 입력은 버린다', () => {
  expect(marketFilters({ region: '마포구', slot: ['weekend', 'weekday-evening'], activity: '../profile' })).toEqual({});
  expect(marketSharePath({})).toBe('/try-together');
});

test('공개 화면은 집계 범위만 읽고 개인 정보 필드를 전달하지 않는다', () => {
  const cell = { region: 'seoul-northwest', activity: 'coffee', slot: 'weekend', band: '5–9' };
  expect(marketPublicCatalog.parse({ campaigns: [], cells: [{ ...cell, rawCount: 5, address: 'hidden' }] })).toEqual({
    campaigns: [], cells: [cell],
  });
  expect(marketPublicCatalog.safeParse({ campaigns: [], cells: [{ ...cell, band: '1–4' }] }).success).toBe(false);
});
