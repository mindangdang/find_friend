import { z } from 'zod';
import { idSchema, timeSchema } from '@/infrastructure/supabase/contracts';

export const storyScope = z.enum(['new', 'met', 'all']);
export const storyKind = z.enum(['TEXT', 'MEETING_INTENT', 'BORED_NOW', 'ACTIVITY_INTENT']);
export const storyCard = z.object({ id: idSchema, text: z.string(), expiresAt: timeSchema,
  kind: storyKind.default('TEXT'), intensity: z.int().min(1).max(3).nullish(),
  version: idSchema.optional(), v7: z.boolean().optional(), hasPhoto: z.boolean().optional(),
  activity: z.object({ id: z.string(), label: z.string() }).nullish(),
  purpose: z.string().nullish(), availableAt: timeSchema.nullish(),
  durationMinutes: z.int().min(15).max(480).nullish(), budgetMax: z.int().min(0).max(10000000).nullish(),
  acceptsProposals: z.boolean().optional(),
});
export type StoryKind = z.infer<typeof storyKind>;
export type Story = z.infer<typeof storyCard>;
export type StoryScope = z.infer<typeof storyScope>;

export const quickStoryLabels = {
  MEETING_INTENT: '새로운 친구를 만나고 싶어요',
  BORED_NOW: '나 지금 심심해요',
  ACTIVITY_INTENT: '함께할 사람 찾아요',
};
