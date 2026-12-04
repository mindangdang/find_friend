import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { Button, Icon, Row, T, useColors } from '@/components/ui';
import { useApp } from '@/lib/api';
import { supabase } from '@/infrastructure/supabase/client';

const result = z.object({ state: z.enum(['ready', 'checking', 'too_far', 'unavailable']) });
const labels = {
  ready: '모든 친구의 이동 조건이 확인됐어요.',
  checking: '선택한 친구들의 이동 시간을 확인하고 있어요.',
  too_far: '일부 친구가 이동 거리 조건을 충족하지 않아요.',
  unavailable: '이동 시간을 확인하지 못했어요. 다시 시도해 주세요.',
};

export function useGroupPreflight(invitees: string[], enabled: boolean, groupId?: string) {
  const uid = useApp((state) => state.uid);
  return useQuery({
    queryKey: [uid, 'groupPreflight', groupId ?? null, [...invitees].sort()],
    enabled: Boolean(uid) && enabled,
    staleTime: 0,
    retry: false,
    refetchInterval: ({ state }) => state.data?.state === 'checking' && !state.error ? 15000 : false,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('group_preflight', { body: { invitees, groupId } });
      if (error) throw new Error(error.code === 'P0001' ? error.message : labels.unavailable);
      return result.parse(data);
    },
  });
}

export function GroupPreflight({ check }: { check: ReturnType<typeof useGroupPreflight> }) {
  const colors = useColors();
  const state = check.error ? 'unavailable' : check.data?.state ?? 'checking';
  return <>
    <Row>
      <Icon name={state === 'ready' ? 'check' : 'clock'} color={colors.textSecondary} />
      <T style={{ flex: 1 }} type="small" accessibilityLiveRegion="polite">{check.error?.message ?? labels[state]}</T>
    </Row>
    {state === 'unavailable' && <Button label="이동 시간 다시 확인" compact variant="secondary" onPress={() => void check.refetch()} />}
  </>;
}
