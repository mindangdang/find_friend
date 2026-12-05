import { z } from 'zod';
import { idSchema, timeSchema } from '@/infrastructure/supabase/contracts';

export const storyScope = z.enum(['new', 'met', 'all']);
export const storyKind = z.enum(['TEXT', 'MEETING_INTENT', 'BORED_NOW']);
export const storyCard = z.object({ id: idSchema, text: z.string(), expiresAt: timeSchema,
  kind: storyKind.default('TEXT'), intensity: z.int().min(1).max(3).nullish() });
export type StoryKind = z.infer<typeof storyKind>;
export type Story = z.infer<typeof storyCard>;
export type StoryScope = z.infer<typeof storyScope>;

export const quickStoryLabels = {
  MEETING_INTENT: '새로운 친구를 만나고 싶어요',
  BORED_NOW: '나 지금 심심해요',
};
