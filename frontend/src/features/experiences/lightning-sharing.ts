import { useMutation, useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { queryClient, supabase } from '@/lib/api';

async function lightningSharing(id: string, share?: boolean) {
  const { data, error } = await supabase.rpc('group_journey_lightning', { mid: id, share });
  if (error) throw new Error(error.code === 'P0001' ? error.message : '기록 공유 상태를 확인하지 못했어요.');
  return z.boolean().parse(data);
}

export function useLightningSharing(uid: string, id: string, enabled: boolean) {
  const key = [uid, 'lightning_journey', id];
  const status = useQuery({ queryKey: key, queryFn: () => lightningSharing(id), enabled });
  const change = useMutation({
    mutationFn: (share: boolean) => lightningSharing(id, share),
    onSuccess: (shared) => {
      queryClient.setQueryData(key, shared);
      void queryClient.invalidateQueries({ queryKey: [uid, 'group_experience'] });
    },
  });
  return { status, change };
}
