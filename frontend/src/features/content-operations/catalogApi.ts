import { useMutation, useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { rpcOutput } from '@/infrastructure/supabase/rpc';
import { situationMetadata } from '@/features/situations/contract';
import { queryClient, useApp } from '@/lib/api';

const aliasSchema = z.object({ label: z.string(), active: z.boolean(), listed: z.boolean() });
const activitySchema = z.object({
  id: z.string(), label: z.string(), category: z.string(), tags: z.array(z.string()),
  active: z.boolean(), aliasEntries: z.array(aliasSchema),
});
const frequencySchema = z.enum(['once', 'occasionally', 'weekly', 'several_weekly', 'undecided']);
const combinationSchema = z.enum(['all', 'any']);
const presetSchema = z.object({
  id: z.string(), title: z.string(), activityIds: z.array(z.string()), active: z.boolean(),
  frequency: frequencySchema.optional(), combination: combinationSchema.optional(), eventId: z.uuid().optional(), situation: situationMetadata.optional(),
});
const catalogSchema = z.object({
  categories: z.array(z.object({ id: z.string(), label: z.string() })),
  activities: z.array(activitySchema),
  presets: z.array(presetSchema),
});

export type CatalogActivity = z.infer<typeof activitySchema>;
export type CatalogAlias = z.infer<typeof aliasSchema>;
export type CatalogPreset = z.infer<typeof presetSchema>;
export type ManagedCatalog = z.infer<typeof catalogSchema>;

type CatalogWrite =
  | { action: 'save_activity'; body: Omit<CatalogActivity, 'aliasEntries'> & { createOnly: boolean } }
  | { action: 'save_alias'; body: CatalogAlias & { id: string; previousLabel?: string } }
  | { action: 'save_preset'; body: CatalogPreset & { createOnly: boolean } };

export function useManagedCatalog() {
  const uid = useApp((state) => state.uid);
  return useQuery({ queryKey: [uid, 'intent_catalog', 'manage'], enabled: Boolean(uid),
    queryFn: () => rpcOutput('intent_catalog', 'manage', {}, catalogSchema) });
}

export function useCatalogWrite() {
  return useMutation({
    mutationFn: ({ action, body }: CatalogWrite) => rpcOutput(action === 'save_preset' ? 'situation_home' : 'intent_catalog',
      action, body, z.object({ ok: z.literal(true) })),
    onMutate: () => useApp.getState().uid,
    onSuccess: async (_result, _request, uid) => {
      if (uid && uid === useApp.getState().uid) {
        await Promise.all(['intent_catalog', 'situation_home'].map((key) => queryClient.invalidateQueries({ queryKey: [uid, key] })));
      }
    },
  });
}
