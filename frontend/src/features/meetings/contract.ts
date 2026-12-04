import { z } from 'zod';
import { idSchema, timeSchema } from '@/infrastructure/supabase/contracts';

export const meetingStatusSchema = z.enum(['VOTING', 'FUNDING', 'CONFIRMED', 'VERIFIED', 'CLOSED', 'CANCELLED']);
export const depositStatusSchema = z.enum(['UNPAID', 'PAYMENT_PENDING', 'HELD', 'REFUND_PENDING', 'REFUNDED', 'UNDER_REVIEW', 'FORFEITED', 'FAILED']);
export const candidateSchema = z.object({
  id: idSchema, startsAt: timeSchema, votes: z.int().nonnegative(), voted: z.boolean(), eligible: z.boolean(),
});
export const participantSchema = z.object({
  id: idSchema, name: z.string(), state: z.enum(['ATTENDING', 'CHECKED_IN', 'CANCELLED', 'REVIEW', 'NO_SHOW']),
});
export const meetingSchema = z.object({
  id: idSchema, groupId: idSchema, groupName: z.string(), proposer: idSchema.nullable(),
  title: z.string(), place: z.string(), address: z.string(), lat: z.number(), lon: z.number(),
  startsAt: timeSchema.nullable(), status: meetingStatusSchema, version: z.int().positive(), amount: z.int().positive(),
  closedAt: timeSchema.nullable(), checkinOpensAt: timeSchema.nullable(), checkinClosesAt: timeSchema.nullable(),
  cancelUntil: timeSchema.nullable(), canCheckIn: z.boolean(), now: timeSchema,
  candidates: z.array(candidateSchema), participants: z.array(participantSchema), myDeposit: depositStatusSchema.nullable(),
  activeMembers: z.int().nonnegative(), minAttendance: z.int().positive(), heldCount: z.int().nonnegative(),
  payUntil: timeSchema.nullable(), fundingOpen: z.boolean(), selectedCandidateId: idSchema.nullable(),
});

type MeetingId = { meetingId: string };
type CheckinSample = { measuredAt: string; lat: number; lon: number; accuracy: number | null; mocked: boolean };
export type MeetingCommand =
  | { action: 'vote'; body: MeetingId & { candidateId: string; remove: boolean } }
  | { action: 'select_candidate'; body: MeetingId & { candidateId: string } }
  | { action: 'consent_and_pay'; body: MeetingId & { version: number; consent: true; key: string; fail?: boolean } }
  | { action: 'checkin'; body: MeetingId & CheckinSample & { nonce: string } }
  | { action: 'cancel_attendance' | 'cancel_meeting' | 'clock' | 'mock_checkin'; body: MeetingId };

export const challengeSchema = z.object({ nonce: idSchema, expiresAt: timeSchema });
