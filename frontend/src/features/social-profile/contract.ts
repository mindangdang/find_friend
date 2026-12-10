import { z } from 'zod';

export const trustSchema = z.object({
  identity: z.boolean(), face: z.boolean(), meetings: z.int().nonnegative(), repeats: z.int().nonnegative(),
  recent: z.boolean(), rate: z.int().min(0).max(100).nullable(),
});
export type Trust = z.infer<typeof trustSchema>;
