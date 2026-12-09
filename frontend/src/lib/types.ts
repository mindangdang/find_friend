import type { PublicIntent } from '@/features/meeting-intents/contract';
import type { Story } from '@/features/social-stories/contract';
import type { IntentCard } from '@/features/meeting-intents/api';

import type { z } from 'zod';
import type { candidateSchema, participantSchema, meetingSchema, meetingStatusSchema, depositStatusSchema } from '@/features/meetings/contract';

export type SocialMode = 'E' | 'I';
export type Status = 'FORMING' | 'ACTIVE' | 'MEETING_SCHEDULED' | 'VERIFIED' | 'EXPIRED' | 'DISBANDED';
export type MeetingStatus = z.infer<typeof meetingStatusSchema>;
export type DepositStatus = z.infer<typeof depositStatusSchema>;
export type Interest = { id: string; label: string };

export type Person = { id: string; nickname: string; age: number; region: string; photo: string; bio: string; verified: boolean; minutes: number | null; interests: string[]; commonInterests: string[]; commonActivities?: string[]; intent?: IntentCard | null; intents?: PublicIntent[]; story?: Story | null };
export type Profile = Person & { inviteEligible: boolean };
export type Self = { id: string; now: string; active: boolean; status: string; socialMode: SocialMode | null; acceptingInvites: boolean; terms: boolean; identity: boolean; face: boolean; age: number | null; admin: boolean; notificationsEnabled: boolean; nickname: string | null; photo: string | null; bio: string | null; region: string | null; gender: string | null; interests: string[] };
export type Member = { id: string; nickname: string };
export type Group = { id: string; intentTitle?: string; friendGroup?: boolean; name: string; description: string; creator: string | null; status: Status; deadline: string | null; activatedAt: string | null; canChat: boolean; memberCount: number; members: Member[]; pendingCount: number; declinedCount: number; latestMessage: string | null; latestAt: string | null; unread: number };
export type Invite = { id: string; intentTitle?: string; name: string; description: string; sender: string | null; senderProfile: Person | null; members: Member[]; date: string; routeState: 'ready' | 'checking' | 'too_far' | 'unavailable' };
export type Message = { id: string; author: string | null; name: string | null; text: string; activityId?: string | null; replyId: string | null; replyText: string | null; kind: 'SYSTEM' | 'TEXT'; createdAt: string };
export type Candidate = z.infer<typeof candidateSchema>;
export type Participant = z.infer<typeof participantSchema>;
export type Meeting = z.infer<typeof meetingSchema>;
export type Deposit = { id: string; meetingId: string; title: string; amount: number; status: DepositStatus; version: number; dispute: string | null };
export type Notice = { id: string; title: string; body: string; path: string | null; created_at: string; read_at: string | null };
export type Block = { id: string; name: string };
export type Review = { reports: { id: string; reason: string; target_user: string | null; storyEvidence?: string | null }[]; disputes: { id: string; reason: string }[]; noShows?: { id: string; title: string }[] };
