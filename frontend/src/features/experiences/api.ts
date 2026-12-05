import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { idSchema, type RpcBody } from '@/infrastructure/supabase/contracts';
import { rpcOutput } from '@/infrastructure/supabase/rpc';
import { useApp } from '@/lib/api';
import { activitySchema } from '@/features/activities/api';

export const windowSchema = z.object({ startsAt: z.string(), endsAt: z.string(), budget: z.int().nullable() });
export const memorySchema = z.object({
  kind: z.enum(['regular', 'lightning']), id: idSchema, title: z.string(), startsAt: z.string(), address: z.string().nullable(), place: z.string().nullable(), activity: z.string().nullable(),
  lat: z.number().nullable(), lon: z.number().nullable(), note: z.string().nullable(), revisit: z.boolean().nullable(), canWrite: z.boolean(),
  attendees: z.array(z.object({ id: idSchema, name: z.string() })),
});
export type JourneyMemory = z.infer<typeof memorySchema>;
export const journeyLifestyleSchema = z.object({ key: z.string(), value: z.string(), common: z.boolean() });
const schemas = {
  availability: windowSchema.partial().extend({
    now: z.string(), startsAt: z.string().nullable(), endsAt: z.string().nullable(),
  }),
  overview: z.object({
    name: z.string(), description: z.string(), createdAt: z.string(), activatedAt: z.string().nullable(),
    joinedLater: z.boolean().nullable(), activeDays: z.int().nonnegative().nullable(),
    members: z.array(z.object({ id: idSchema, name: z.string(), photo: z.string().nullable(), bio: z.string(),
      interests: z.array(z.string()), lifestyle: z.array(journeyLifestyleSchema) })),
    commonInterests: z.array(z.string()), meetings: z.int(), places: z.int(), activities: z.int(), finishedQuests: z.int(),
    milestones: z.array(z.string()), shared: z.array(z.object({ id: idSchema, title: z.string(), available: z.boolean() })),
    nextMeeting: z.object({ id: idSchema, title: z.string(), startsAt: z.string(), kind: z.enum(['regular', 'lightning']) }).nullable(), memoryMeetings: z.array(memorySchema),
  }),
  suggestion: activitySchema.nullable(),
  quests: z.array(z.object({
    id: z.string(), title: z.string(), description: z.string(), activityId: idSchema,
    startedAt: z.string().nullable(), completedAt: z.string().nullable(),
  })),
  planner: z.object({
    windows: z.array(windowSchema), activities: z.array(activitySchema),
    roles: z.array(z.object({ role: z.string(), name: z.string(), mine: z.boolean() })),
  }),
  followup: z.object({ eligible: z.boolean(), submitted: z.boolean() }),
  preferences: z.object({
    groups: z.boolean(), meetings: z.boolean(), saved_events: z.boolean(), trends: z.boolean(), quests: z.boolean(),
    followups: z.boolean(), quiet_from: z.int().nullable(), quiet_until: z.int().nullable(),
  }),
};

export function useGroupExperience<Action extends keyof typeof schemas>(action: Action, body: RpcBody = {}, enabled = true) {
  const uid = useApp((state) => state.uid);
  type Result = z.output<(typeof schemas)[Action]>;
  return useQuery<Result, Error>({
    queryKey: [uid, 'group_experience', action, body],
    enabled: Boolean(uid) && enabled,
    ...(action === 'overview' ? { gcTime: 0, refetchInterval: 15000 } : {}),
    queryFn: () => rpcOutput('group_experience_read', action, body, schemas[action]) as Promise<Result>,
  });
}
