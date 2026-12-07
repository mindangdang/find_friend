import { useMutation, useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { publicIntent } from '@/features/meeting-intents/contract';
import { idSchema } from '@/infrastructure/supabase/contracts';
import { rpcOutput } from '@/infrastructure/supabase/rpc';
import { queryClient, useApp } from '@/lib/api';

const personSchema = z.object({
  id: idSchema, nickname: z.string(), region: z.string(), photo: z.string().nullable(),
  minutes: z.number().nullable(), otherActivities: z.boolean(),
});
const optionSchema = personSchema.extend({ offers: z.array(publicIntent), matched: z.boolean() });
const profileSchema = personSchema.extend({ bio: z.string(), interests: z.array(z.string()), opportunities: z.array(optionSchema) });
const settingsSchema = z.object({ discoverable: z.boolean(), otherActivities: z.boolean() });

export type OpportunityPerson = z.infer<typeof optionSchema>;
export type SearchCriteria = { activity?: string; person?: string; purpose?: string };

export function useOpportunityPeople(criteria: SearchCriteria = {}, enabled = true) {
  const uid = useApp((state) => state.uid);
  return useQuery({ queryKey: [uid, 'v7_discovery', criteria], enabled: Boolean(uid) && enabled,
    refetchInterval: 30000,
    queryFn: () => rpcOutput('v7_discovery', 'search', criteria, z.array(optionSchema)) });
}

export function useOpportunityProfile(id: string) {
  const uid = useApp((state) => state.uid);
  const valid = idSchema.safeParse(id).success;
  return useQuery({ queryKey: [uid, 'v7_discovery', 'profile', id], enabled: Boolean(uid) && valid,
    queryFn: () => rpcOutput('v7_discovery', 'profile', { person: id }, profileSchema.nullable()) });
}

export function useOpportunitySettings() {
  const uid = useApp((state) => state.uid);
  const settings = useQuery({ queryKey: [uid, 'v7_discovery', 'settings'], enabled: Boolean(uid),
    queryFn: () => rpcOutput('v7_discovery', 'settings', {}, settingsSchema) });
  const update = useMutation({
    mutationFn: (body: z.infer<typeof settingsSchema>) => rpcOutput('v7_discovery', 'preferences', body, settingsSchema),
    onSuccess: (data) => {
      queryClient.setQueryData([uid, 'v7_discovery', 'settings'], data);
      void queryClient.invalidateQueries({ queryKey: [uid, 'v7_discovery'] });
    },
  });
  return { settings, update };
}
