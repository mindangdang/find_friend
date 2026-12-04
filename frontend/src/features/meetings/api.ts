import { useCallback, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { useMutation, useQuery } from '@tanstack/react-query';
import { actionResult } from '@/infrastructure/supabase/contracts';
import { rpcOutput } from '@/infrastructure/supabase/rpc';
import { queryClient, supabase, useApp } from '@/lib/api';
import { challengeSchema, meetingSchema, type MeetingCommand } from './contract';

export function useMeeting(id: string | undefined) {
  const uid = useApp((state) => state.uid);
  const [focused, setFocused] = useState(false);
  const query = useQuery({
    queryKey: [uid, 'meeting', { id }],
    queryFn: () => rpcOutput('app_query', 'meeting', { id }, meetingSchema.nullable()),
    enabled: Boolean(id && uid),
    refetchInterval: focused ? 10000 : false,
  });
  const { refetch } = query;
  useFocusEffect(useCallback(() => {
    if (!uid || !id) return;
    setFocused(true);
    void refetch();
    const channel = supabase.channel('meeting-revisions:' + id + ':' + uid)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'meeting_revisions', filter: 'meeting_id=eq.' + id }, () => {
        void queryClient.invalidateQueries({ queryKey: [uid, 'meeting', { id }] });
      })
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') void refetch();
      });
    return () => { setFocused(false); void supabase.removeChannel(channel); };
  }, [id, uid, refetch]));
  return query;
}

export function useMeetingCommand() {
  return useMutation({
    mutationFn: async ({ action, body }: MeetingCommand) => {
      if (action === 'clock') return rpcOutput('app_command', action, body, actionResult.partial({ id: true }));
      const result = await rpcOutput('app_command', action, body, actionResult);
      if (result.status === 'RETRY') throw new Error(result.message ?? '위치를 다시 확인해 주세요.');
      return result;
    },
    onMutate: () => useApp.getState().uid,
    onSuccess: async (_result, { action, body }, uid) => {
      if (!uid || useApp.getState().uid !== uid) return;
      if (action === 'clock') {
        await queryClient.invalidateQueries({ queryKey: [uid] });
        return;
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: [uid, 'meeting', { id: body.meetingId }] }),
        ...['meetings', 'deposits', 'groups', 'group', 'notifications'].map((kind) =>
          queryClient.invalidateQueries({ queryKey: [uid, kind] })),
      ]);
    },
  });
}

export function requestCheckinChallenge(meetingId: string) {
  return rpcOutput('app_command', 'checkin_challenge', { meetingId }, challengeSchema);
}
