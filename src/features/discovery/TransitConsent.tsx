import { useMutation, useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { Button, Card, ErrorText, T, useColors } from '@/components/ui';
import { rpcOutput } from '@/infrastructure/supabase/rpc';
import { queryClient } from '@/lib/api';

export function TransitConsent({ uid }: { uid: string }) {
  const colors = useColors();
  const key = [uid, 'transit_consent'];
  const status = useQuery({ queryKey: key, queryFn: () => rpcOutput('transit_consent', 'get', {}, z.boolean()) });
  const save = useMutation({
    mutationFn: (action: 'allow' | 'revoke') => rpcOutput('transit_consent', action, {}, z.boolean()),
    onSuccess: (permission) => {
      queryClient.setQueryData(key, permission);
      void queryClient.invalidateQueries({ queryKey: [uid, 'discovery_map'] });
    },
  });
  return <Card>
    <T type="h3">대중교통 이동 시간 추천</T>
    <T color={colors.textSecondary}>동의한 두 사람의 거주 좌표를 카카오에 보내 양방향 대중교통 시간을 계산해요. 다른 친구에게는 생활권과 이동 시간 구간이 보여요. 언제든 동의를 철회할 수 있어요.</T>
    <ErrorText error={status.error || save.error} />
    {status.data !== undefined && <Button label={status.data ? '카카오 경로 조회 동의 철회' : '카카오 경로 조회 동의'}
      variant="secondary" busy={save.isPending} onPress={() => save.mutate(status.data ? 'revoke' : 'allow')} />}
  </Card>;
}
