import { z } from 'zod';
import { idSchema, timeSchema } from '@/infrastructure/supabase/contracts';
import { depositStatusSchema, meetingSchema } from '@/features/meetings/contract';
import { publicIntent, type IntentSearch } from '@/features/meeting-intents/contract';
import { routeState } from '@/features/discovery/route-contract';
import type { Block, Deposit, Group, Invite, Meeting, Notice, Person, Profile, Review, Self, SocialMode } from './types';

export const personCard = z.object({
  id: idSchema, nickname: z.string(), age: z.int().min(19), region: z.string(), photo: z.string(), bio: z.string(),
  verified: z.literal(true), minutes: z.int().min(0).max(180).nullable(),
  interests: z.array(z.string()), commonInterests: z.array(z.string()),
});

export const intentPlan = z.object({ label: z.string(), startsAt: timeSchema.nullable(), endsAt: timeSchema.nullable(),
  durationMinutes: z.int().positive(), purpose: z.string().nullable() });
const member = z.object({ id: idSchema, nickname: z.string() });
const group = z.object({
  id: idSchema, intentTitle: z.string().optional(), friendGroup: z.boolean().optional(), introRequired: z.boolean().optional(),
  name: z.string(), description: z.string(), creator: idSchema.nullable(),
  status: z.enum(['FORMING', 'ACTIVE', 'MEETING_SCHEDULED', 'VERIFIED', 'EXPIRED', 'DISBANDED']),
  deadline: timeSchema.nullable(), activatedAt: timeSchema.nullable(), canChat: z.boolean(),
  memberCount: z.int().nonnegative(), members: z.array(member), pendingCount: z.int().nonnegative(),
  declinedCount: z.int().nonnegative(), latestMessage: z.string().nullable(), latestAt: timeSchema.nullable(), unread: z.int().nonnegative(),
});

type Responses = {
  self: Self; groups: Group[]; group: Group | null; invites: Invite[];
  meetings: Meeting[]; meeting: Meeting | null; deposits: Deposit[]; profile: Profile | null;
  group_candidates: Person[]; blocks: Block[]; notifications: Notice[]; moderation: Review;
};

export type AppQuery = keyof Responses;
type EmptyBody = Record<string, never>;
export type AppQueryBody<Action extends AppQuery> = Action extends 'group_candidates' ? { id: string; offset?: number }
  : Action extends 'group' | 'profile' | 'meeting' ? { id?: string } : EmptyBody;

type Position = { lat: number; lon: number; region: string };
type MeetingPlan = { title: string; place: string; address: string; lat: number; lon: number; candidates: string[] };
type CommandBodies = {
  terms: EmptyBody;
  mock_identity: EmptyBody;
  delete_request: EmptyBody;
  social_preferences: { mode?: SocialMode; acceptingInvites?: boolean };
  set_location: Position;
  mock_face: { photo: string };
  save_profile: { nickname: string; gender: string; bio?: string; interests: string[] } & Partial<Position>;
  create_group: { name: string; description: string; invitees: string[]; intent?: IntentSearch };
  invite: { groupId: string; userId: string };
  accept_invite: { groupId: string };
  decline_invite: { groupId: string };
  leave_group: { groupId: string };
  mark_read: { groupId: string };
  send_message: { groupId: string; text: string; replyId?: string; clientId?: string; promptId?: string };
  block: { userId: string };
  unblock: { userId: string };
  report: { userId?: string; groupId?: string; messageId?: string; reason: string };
  read_notification: { id: string };
  notifications_settings: { enabled: boolean };
  register_push: { token: string };
  unregister_push: { token: string };
  clock: { minutes: number } | { reset: true };
  propose_meeting: MeetingPlan & { groupId: string };
  revise_meeting: MeetingPlan & { groupId: string; meetingId: string };
  dispute: { meetingId: string; version: number; reason: string };
  review_report: { id: string; decision?: string };
  review_dispute: { id: string; decision?: string };
  review_no_show: { id: string; decision?: string };
};
export type AppCommand = {
  [Action in keyof CommandBodies]: { action: Action } &
    (CommandBodies[Action] extends EmptyBody ? { body?: EmptyBody } : { body: CommandBodies[Action] });
}[keyof CommandBodies];

export const queryResponse: { [Action in AppQuery]: z.ZodType<Responses[Action]> } = {
  self: z.object({
    id: idSchema, now: timeSchema, active: z.boolean(), status: z.string(), socialMode: z.enum(['E', 'I']).nullable(),
    acceptingInvites: z.boolean(), terms: z.boolean(), identity: z.boolean(), face: z.boolean(), age: z.int().nullable(),
    admin: z.boolean(), notificationsEnabled: z.boolean(), nickname: z.string().nullable(), photo: z.string().nullable(),
    contentOperator: z.boolean().optional(), supplierOperator: z.boolean().optional(),
    bio: z.string().nullable(), region: z.string().nullable(), gender: z.string().nullable(), interests: z.array(z.string()),
  }),
  groups: z.array(group), group: group.nullable(),
  invites: z.array(z.object({
    id: idSchema, name: z.string(), description: z.string(), sender: z.string().nullable(),
    intentTitle: z.string().optional(), senderProfile: personCard.nullable(), date: timeSchema, members: z.array(member), routeState,
  })),
  meetings: z.array(meetingSchema), meeting: meetingSchema.nullable(),
  deposits: z.array(z.object({
    id: idSchema, meetingId: idSchema, title: z.string(), amount: z.int().positive(),
    status: depositStatusSchema, version: z.int().positive(), dispute: z.string().nullable(),
  })),
  profile: personCard.extend({ inviteEligible: z.boolean(), intents: z.array(publicIntent).optional() }).nullable(),
  group_candidates: z.array(personCard),
  blocks: z.array(z.object({ id: idSchema, name: z.string() })),
  notifications: z.array(z.object({
    id: idSchema, title: z.string(), body: z.string(), path: z.string().nullable(),
    created_at: timeSchema, read_at: timeSchema.nullable(),
  })),
  moderation: z.object({
    reports: z.array(z.object({ id: idSchema, reason: z.string(), target_user: idSchema.nullable(), storyEvidence: z.string().nullish() })),
    disputes: z.array(z.object({ id: idSchema, reason: z.string() })),
    noShows: z.array(z.object({ id: idSchema, title: z.string() })).optional(),
  }),
};

const chatRewardSchema = z.object({ reason: z.enum(['first', 'restart', 'reply', 'exchange']), delta: z.int().positive() });

export type ChatReward = z.infer<typeof chatRewardSchema>;

export const commandResponse = z.union([
  z.object({ id: idSchema, status: z.string().optional(), version: z.int().positive().optional(), rewards: z.array(chatRewardSchema).optional() }),
  z.object({ ok: z.literal(true), id: idSchema.optional(), status: z.string().optional() }),
  z.object({ status: z.string(), id: idSchema.optional() }),
]);
