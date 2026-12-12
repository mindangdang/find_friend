import { useMutation, useQuery } from '@tanstack/react-query';
import { useIsFocused } from 'expo-router';
import { useEffect } from 'react';
import { z } from 'zod';
import { idSchema, type RpcBody } from '@/infrastructure/supabase/contracts';
import { rpcOutput } from '@/infrastructure/supabase/rpc';
import { socialingMatch } from '@/features/socialing/contract';
import { queryClient, useApp } from '@/lib/api';

export const schedules = {
  WEEKDAY_MORNING: '평일 오전', WEEKDAY_LUNCH: '평일 점심', WEEKDAY_AFTERNOON: '평일 오후',
  WEEKDAY_EVENING: '평일 저녁', WEEKEND: '주말',
} as const;
export const occupations = {
  student: '대학생', graduate: '대학원생', employee: '직장인', jobseeker: '취업 준비', freelance: '프리랜서', other: '기타',
} as const;
export const purposes = { friend: '동네 친구', study: '공부', hobby: '취미', exercise: '운동' } as const;

const preferences = z.object({
  minAge: z.number(), maxAge: z.number(), km: z.number(), schedule: z.array(z.enum(Object.keys(schedules) as (keyof typeof schedules)[])),
  occupation: z.enum(Object.keys(occupations) as (keyof typeof occupations)[]), purpose: z.enum(Object.keys(purposes) as (keyof typeof purposes)[]), budget: z.number(),
  interests: z.array(z.string()).default([]), shareBasics: z.boolean(), sharePhoto: z.boolean(), receive: z.boolean(),
});
export type Preferences = z.infer<typeof preferences>;
const intro = z.object({
  id: idSchema, photo: z.string().nullable(), age: z.number().nullable(),
  gender: z.string().nullable(), region: z.string().nullable(), occupation: z.enum(Object.keys(occupations) as (keyof typeof occupations)[]).nullable(), seen: z.boolean(),
});
export type GroupIntro = z.infer<typeof intro>;
const engagement = z.object({
  room: idSchema,
  state: z.enum(['TRIAL', 'EXTENDED', 'ACTIVITY_AGREED', 'ESTABLISHED', 'EXPIRED', 'CLOSED']),
  activatedAt: z.string(), originalDeadline: z.string(), deadline: z.string(), serverTime: z.string(),
  deadlineNotice: z.boolean(), extensionHours: z.number(), extensionQuorum: z.number(), extensionCount: z.number(),
  extensionVotes: z.number(), extensionVoted: z.boolean(), canExtend: z.boolean(),
  agreedActivity: idSchema.nullable(), establishedActivity: idSchema.nullable(),
});
const group = z.object({
  state: z.enum(['IDLE', 'WAITING', 'PROPOSED', 'ACCEPTED', 'ACTIVE']),
  offer: idSchema.nullable(), room: idSchema.nullable(), expiresAt: z.string().nullable(),
  introRequired: z.boolean().default(false), v113: z.boolean().default(false), replacements: z.number().default(0),
  profileReady: z.boolean().default(false), needsConsent: z.boolean().default(false),
  offered: z.number(), accepted: z.number(), prefs: preferences.nullable(),
  intro: z.array(intro), members: z.array(z.object({
    id: idSchema, name: z.string(), receive: z.boolean(), connected: z.boolean(),
  })), lastMessageAt: z.string().nullable(), inactive: z.boolean(),
  identity: z.object({
    title: z.string(), themeKey: z.string(), interests: z.array(z.string()), description: z.string(),
  }).nullable().default(null),
  engagement: engagement.nullable().default(null),
  socialing: socialingMatch.nullable().default(null),
});
export type FriendGroup = z.infer<typeof group>;
export type GroupEngagement = z.infer<typeof engagement>;
const agreement = z.object({
  required: z.number(), count: z.number(), version: z.number(), canAgree: z.boolean(), agreed: z.boolean(),
}).nullable();

const wallet = z.object({
  balance: z.number(), dailyCap: z.number(), debt: z.number(), earnedToday: z.number(),
  cost: z.object({ interest: z.number(), pair: z.number(), program: z.number(), recall: z.number() }),
  entries: z.array(z.object({ id: idSchema, delta: z.number(), reason: z.string(), at: z.string() })),
});
const activity = z.object({
  id: idSchema, title: z.string(), venue: z.string(), budget: z.number(), costNote: z.string(), minutes: z.number(), minimum: z.number(),
  private: z.boolean(), mine: z.boolean(), state: z.enum(['VOTING', 'CONFIRMED', 'CANCELLED']),
  system: z.boolean().default(false), depositRequired: z.boolean().default(false), commitmentStarted: z.boolean().default(false),
  chosen: z.number().nullable(), options: z.array(z.string()), votes: z.array(z.number()),
  choices: z.array(z.number()), confirmed: z.boolean(), attended: z.boolean(), confirmedCount: z.number(),
  attendance: z.enum(['NONE', 'SELF', 'PEER', 'RECEIVED', 'ABSENT', 'DISPUTED']),
  attendancePeers: z.array(z.object({ id: idSchema, name: z.string(), selected: z.boolean() })),
});
export type FriendActivity = z.infer<typeof activity>;
const sharedProgram = z.object({ id: idSchema, title: z.string(), price: z.number() });
const recommendation = sharedProgram.extend({
  venue: z.string(), starts: z.string(), minutes: z.number(), seats: z.number(), reason: z.string(),
});
const provenance = z.object({ room: idSchema, confirmed: z.number(), selected: z.boolean() });

function useFriendQuery<Schema extends z.ZodType>(rpc: 'friend_group' | 'friend_points' | 'friend_activity' | 'friend_program',
  action: string, body: RpcBody, schema: Schema, enabled = true, interval?: number | ((data: z.output<Schema> | undefined) => number | false)) {
  const uid = useApp((state) => state.uid);
  const focused = useIsFocused();
  return useQuery({
    queryKey: [uid, rpc, action, body], enabled: Boolean(uid) && enabled && focused,
    refetchInterval: (query) => focused && (typeof interval === 'function' ? interval(query.state.data) : interval ?? false),
    queryFn: () => rpcOutput(rpc, action, body, schema),
  });
}

export const useFriendGroup = (enabled = true) => useFriendQuery('friend_group', 'status', {}, group, enabled, (data) => {
  if (data?.state === 'IDLE') return false;
  if (data?.engagement && ['TRIAL', 'EXTENDED', 'ACTIVITY_AGREED'].includes(data.engagement.state)) return 15_000;
  return data?.state === 'ACTIVE' ? 60_000 : 15_000;
});
export const useActivityAgreement = (id: string) =>
  useFriendQuery('friend_group', 'activity_agreement', { id }, agreement, Boolean(id), (data) => data?.canAgree ? 15_000 : false);
export const useFriendWallet = (enabled = true) => useFriendQuery('friend_points', 'wallet', {}, wallet, enabled);
export const useGroupProgramCost = (room: string, peer: string) => useFriendQuery('friend_points', 'program_cost',
  { id: room, peer }, z.number(), Boolean(room && peer));
export const useGroupActivities = (room: string) => useFriendQuery('friend_activity', 'list', { room }, z.array(activity), Boolean(room),
  (data) => data?.some((item) => item.state === 'VOTING') ? 15_000 : 45_000);
export const useGroupActivitySignals = (room: string, enabled: boolean) => useFriendQuery('friend_activity', 'suggest', { room },
  z.object({ interests: z.array(z.string()), purposes: z.array(z.string()), schedule: z.array(z.string()), lowBudget: z.boolean() }),
  Boolean(room) && enabled);
export const useGroupPrograms = (room: string) => useFriendQuery('friend_program', 'list', { room }, z.array(sharedProgram), Boolean(room), 45_000);
export const useGroupRecommendations = (room: string) => useFriendQuery('friend_program', 'recommend', { room }, z.array(recommendation), Boolean(room));
export const useProgramGroup = (id: string, active: boolean) => useFriendQuery('friend_program', 'rooms', { id }, z.array(provenance), active);
export const useProgramGroupCounts = (id: string, enabled: boolean) => useFriendQuery('friend_program', 'operations', { id },
  z.object({ groups: z.number(), confirmed: z.number() }), enabled, 20_000);
export const useCrossGroupPeers = (id: string, enabled: boolean) => useFriendQuery('friend_program', 'recall_peers', { id }, z.array(idSchema), enabled);

export function useFriendChatVisit(room: string, active: boolean, candidatesVisible: boolean) {
  const uid = useApp((state) => state.uid);
  const focused = useIsFocused();
  useEffect(() => {
    if (uid && focused && active) void rpcOutput('friend_group', 'chat_entered', { id: room }, z.boolean()).catch(() => undefined);
  }, [uid, focused, active, room]);
  useEffect(() => {
    if (uid && focused && active && candidatesVisible) {
      void rpcOutput('friend_group', 'first_activity_seen', { id: room }, z.boolean()).catch(() => undefined);
    }
  }, [uid, focused, active, room, candidatesVisible]);
}

export function useFriendGroupWrite() {
  const uid = useApp((state) => state.uid);
  return useMutation({
    mutationFn: ({ action, body = {} }: { action: 'join' | 'cancel' | 'accept' | 'decline' | 'review' | 'privacy' | 'refresh' | 'extend'; body?: RpcBody }) =>
      rpcOutput('friend_group', action, body, group),
    onSuccess: (current, { action }) => {
      if (!uid || uid !== useApp.getState().uid) return;
      queryClient.setQueryData([uid, 'friend_group', 'status', {}], current);
      const scopes = action === 'review' ? ['group', 'groups', 'friend_points']
        : action === 'privacy' ? ['group', 'groups', 'photo', 'friend_activity', 'friend_points'] : ['friend_points'];
      return Promise.all(scopes.map((scope) => queryClient.invalidateQueries({ queryKey: [uid, scope] })));
    },
  });
}

export function useActivityAgreementWrite(id: string) {
  const uid = useApp((state) => state.uid);
  return useMutation({
    mutationFn: ({ version, agree }: { version: number; agree: boolean }) =>
      rpcOutput('friend_group', 'agree_activity', { id, version, agree }, agreement),
    onSuccess: (value) => {
      if (!uid || uid !== useApp.getState().uid) return;
      queryClient.setQueryData([uid, 'friend_group', 'activity_agreement', { id }], value);
      return queryClient.invalidateQueries({ queryKey: [uid, 'friend_group', 'status'] });
    },
    onError: () => uid === useApp.getState().uid
      ? queryClient.invalidateQueries({ queryKey: [uid, 'friend_group', 'activity_agreement', { id }] }) : undefined,
  });
}

type FriendCommand =
  | { rpc: 'friend_activity'; action: 'propose' | 'vote' | 'confirm' | 'attend' | 'attest' | 'withdraw' | 'cancel'; body: RpcBody }
  | { rpc: 'friend_points'; action: 'interest'; body: RpcBody }
  | { rpc: 'friend_program'; action: 'share' | 'select' | 'unselect'; body: RpcBody };
export function useFriendAction() {
  const uid = useApp((state) => state.uid);
  return useMutation({
    mutationFn: ({ rpc, action, body }: FriendCommand) => rpcOutput(rpc, action, body, z.boolean()),
    onSuccess: (_, { rpc }) => {
      if (!uid || uid !== useApp.getState().uid) return;
      const keys = [rpc, 'friend_points', 'activity_connections'];
      if (rpc === 'friend_activity') keys.push('friend_group');
      return Promise.all([...new Set(keys)].map((key) =>
        queryClient.invalidateQueries({ queryKey: [uid, key] })));
    },
  });
}
