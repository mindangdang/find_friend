import { useMutation, useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { purposeLabels } from '@/features/meeting-intents/contract';
import { journeyLifestyleSchema } from '@/features/experiences/api';
import { idSchema, type RpcBody } from '@/infrastructure/supabase/contracts';
import { rpcOutput } from '@/infrastructure/supabase/rpc';
import { queryClient, useApp } from '@/lib/api';

export const hybridEnabled = process.env.EXPO_PUBLIC_DONGNE_V81_HOME !== '1'
  && process.env.EXPO_PUBLIC_DONGNE_V7_HOME !== '1' && process.env.EXPO_PUBLIC_DONGNE_LEGACY_HOME !== '1';
export const directPurpose = z.enum(['friend', 'hobby', 'companion', 'conversation', 'study', 'regular', 'dating']);
export const directLabel = { ...purposeLabels, dating: '연애' };
export const peopleScope = z.enum(['global', 'program', 'community', 'attended', 'friends', 'saved']);
export type Scope = z.infer<typeof peopleScope>;

const settings = z.object({
  direct: z.array(directPurpose), showAge: z.boolean(), aggregateAge: z.boolean(), aggregateGender: z.boolean(),
});
const person = z.object({
  id: idSchema, nickname: z.string(), photo: z.string().nullable(), region: z.string().nullable(),
  bio: z.string().nullable(), age: z.number().nullable(), minutes: z.number().nullable(),
  interests: z.array(z.string()), common: z.array(z.string()), direct: z.array(directPurpose), lifestyle: z.array(journeyLifestyleSchema),
  group: z.boolean(), met: z.boolean(), saved: z.boolean(),
});
export type Person = z.infer<typeof person>;

export function peopleHref(scope: Scope = 'global', scopeId?: string, personId?: string) {
  return { pathname: '/people' as const, params: { scope, scopeId, personId } };
}

export function usePeople(criteria: RpcBody, enabled = true) {
  const uid = useApp((state) => state.uid);
  return useQuery({
    queryKey: [uid, 'v82_people', 'search', criteria], enabled: Boolean(uid) && enabled,
    staleTime: 0, refetchInterval: 20000,
    queryFn: () => rpcOutput('v82_people', 'search', criteria, z.array(person)),
  });
}

export function usePeopleSettings() {
  const uid = useApp((state) => state.uid);
  return useQuery({
    queryKey: [uid, 'v82_people', 'settings'], enabled: Boolean(uid),
    queryFn: () => rpcOutput('v82_people', 'settings', {}, settings),
  });
}

export function usePeopleWrite() {
  const uid = useApp((state) => state.uid);
  return useMutation({
    mutationFn: ({ action, body }: { action: 'save_settings' | 'save'; body: RpcBody }) =>
      rpcOutput('v82_people', action, body, z.union([settings, z.boolean()])),
    onSuccess: async (data) => {
      if (typeof data === 'object') queryClient.setQueryData([uid, 'v82_people', 'settings'], data);
      await Promise.all(['v82_people', 'experience_programs', 'v82_program_summary'].map((key) =>
        queryClient.invalidateQueries({ queryKey: [uid, key] })));
    },
  });
}
