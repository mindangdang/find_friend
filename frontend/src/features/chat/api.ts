import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { idSchema, timeSchema } from '@/infrastructure/supabase/contracts';
import { rpcOutput } from '@/infrastructure/supabase/rpc';
import { useApp } from '@/lib/api';

const messageSchema = z.object({
  id: idSchema,
  author: idSchema.nullable(),
  name: z.string().nullable(),
  text: z.string(),
  activityId: idSchema.nullable().optional(),
  replyId: idSchema.nullable(),
  replyText: z.string().nullable(),
  replyName: z.string().nullish(),
  kind: z.enum(['SYSTEM', 'TEXT']),
  createdAt: timeSchema,
});

export function loadMessages(id: string, before?: { id: string; createdAt: string }) {
  return rpcOutput('app_query', 'chat', { id, beforeAt: before?.createdAt, beforeId: before?.id }, z.array(messageSchema).max(60));
}

export function useChat(id: string, activated: boolean) {
  const uid = useApp((state) => state.uid);
  return useQuery({
    queryKey: [uid, 'chat', { id }],
    queryFn: () => loadMessages(id),
    enabled: Boolean(uid && activated),
    refetchInterval: 10000,
  });
}
