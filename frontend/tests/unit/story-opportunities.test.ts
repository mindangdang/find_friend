import { expect, test } from '@jest/globals';
import { storyCard } from '@/features/social-stories/contract';

const base = {
  id: '10000000-0000-4000-8000-000000000002',
  text: '같이 러닝해요',
  expiresAt: '2026-12-08T05:00:00+09:00',
};

test('accepts legacy story cards without a kind or v7 metadata', () => {
  expect(storyCard.parse(base)).toEqual({ ...base, kind: 'TEXT' });
});

test('recognizes structured v7 activities and rejects invalid budget or duration', () => {
  const story = {
    ...base, kind: 'ACTIVITY_INTENT', activity: { id: 'running', label: '러닝' }, purpose: 'hobby',
    availableAt: '2026-12-07T18:00:00+09:00', durationMinutes: 50, budgetMax: 3000, acceptsProposals: true,
  };
  expect(storyCard.parse(story)).toEqual(story);
  expect(storyCard.safeParse({ ...story, durationMinutes: 0 }).success).toBe(false);
  expect(storyCard.safeParse({ ...story, budgetMax: -1 }).success).toBe(false);
});
