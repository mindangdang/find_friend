import { useMutation, useQuery } from '@tanstack/react-query';
import { useIsFocused } from 'expo-router';
import { z } from 'zod';
import { idSchema } from '@/infrastructure/supabase/contracts';
import { rpcOutput } from '@/infrastructure/supabase/rpc';
import { queryClient, useApp } from '@/lib/api';

const prompt = z.object({
  id: idSchema,
  kind: z.enum(['ICEBREAKER', 'EXPERIENCE', 'FOLLOWUP', 'ACTIVITY', 'PLANNING']),
  theme: z.enum(['exercise', 'boxing', 'cafe', 'study', 'food', 'general']),
  variant: z.int().min(0).max(2),
});

const conversation = z.object({
  stage: z.enum(['legacy', 'intro_pending', 'not_started', 'one_sided', 'active', 'inactive', 'planning', 'activity_agreed', 'closed']),
  activityHint: z.enum(['recommend', 'plan']).nullable(),
  prompt: prompt.nullable(),
});

export type ConversationPrompt = z.infer<typeof prompt>;

export function useGroupConversation(room: string) {
  const uid = useApp((state) => state.uid);
  const focused = useIsFocused();
  return useQuery({
    queryKey: [uid, 'friend_group_conversation', room],
    enabled: Boolean(uid && focused && room),
    refetchInterval: focused ? 45_000 : false,
    queryFn: () => rpcOutput('friend_group_conversation', 'status', { room }, conversation),
  });
}

export function useConversationPromptAction(room: string) {
  const uid = useApp((state) => state.uid);
  return useMutation({
    mutationFn: ({ action, id }: { action: 'rotate' | 'dismiss'; id: string }) =>
      rpcOutput('friend_group_conversation', action, { room, prompt: id }, conversation),
    onSuccess: (value) => {
      if (uid && uid === useApp.getState().uid) {
        queryClient.setQueryData([uid, 'friend_group_conversation', room], value);
      }
    },
  });
}
