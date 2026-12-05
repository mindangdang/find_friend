import { z } from 'zod';
import { idSchema, timeSchema } from '@/infrastructure/supabase/contracts';

export const storyScope = z.enum(['new', 'met', 'all']);
export const storyCard = z.object({ id: idSchema, text: z.string(), expiresAt: timeSchema });
export type Story = z.infer<typeof storyCard>;
export type StoryScope = z.infer<typeof storyScope>;
