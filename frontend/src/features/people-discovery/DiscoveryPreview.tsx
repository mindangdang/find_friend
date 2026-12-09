import { useMutation, useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { StyleSheet, View, type DimensionValue } from 'react-native';
import { Button, ErrorText, Row, T, useColors } from '@/components/ui';
import { rpcOutput } from '@/infrastructure/supabase/rpc';
import { queryClient, supabase, useApp } from '@/lib/api';

export function DiscoveryPreview({ id, scope, open }: { id: string; scope: 'program' | 'community'; open?: boolean }) {
  const uid = useApp((state) => state.uid);
  const key = [uid, 'discovery_preview', scope, id];
  const body = { id, scope };
  const consent = useQuery({
    queryKey: key, enabled: Boolean(uid), queryFn: () => rpcOutput('discovery_preview', 'get', body, z.boolean()),
  });
  const status = useQuery({
    queryKey: [...key, 'status'], enabled: Boolean(uid) && scope === 'community',
    queryFn: () => rpcOutput('discovery_preview', 'status', body, z.boolean()),
  });
  const write = useMutation({
    mutationFn: (enabled: boolean) => rpcOutput('discovery_preview', 'set', { ...body, enabled }, z.boolean()),
    onSuccess: async (value) => {
      queryClient.setQueryData(key, value);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: [uid, 'v82_people'] }),
        queryClient.resetQueries({ queryKey: [uid, 'activity_connections'] }),
        queryClient.invalidateQueries({ queryKey: [uid, 'activity_card_facts'] }),
        queryClient.invalidateQueries({ queryKey: [uid, scope === 'program' ? 'v82_program_summary' : 'community_activity_summary', id] }),
      ]);
    },
  });
  if (consent.isPending) return null;
  if (!consent.data && !(open ?? status.data)) return null;
  return <>
    <T type="small">가입을 검토 중인 사용자에게 이 곳에서 내 공개 프로필을 보여줘요.</T>
    <Button label={consent.data ? '가입 전 프로필 공개 철회' : '가입 전 프로필 공개 동의'}
      variant="secondary" busy={write.isPending} onPress={() => write.mutate(!consent.data)} />
    <ErrorText error={consent.error ?? status.error ?? write.error} />
  </>;
}

const distribution = z.array(z.string()).nullish();
export const compositionShape = {
  ageDistribution: distribution, genderDistribution: distribution,
};

export function CompositionSummary({ ageDistribution, genderDistribution }: z.infer<z.ZodObject<typeof compositionShape>>) {
  const colors = useColors();
  if (!ageDistribution?.length && !genderDistribution?.length) return <T type="small">구성 집계는 동의 인원이 충분할 때 표시돼요.</T>;
  return <>
    {([['성별', genderDistribution], ['연령대', ageDistribution]] as const).map(([label, values]) => values?.length ? <View key={label} style={composition.rows}>
      <T type="small" style={composition.label}>{label}</T>
      {values.map((range) => {
        const match = /^(.*?)\s+(25% 미만|25–50%|50–75%|75% 이상)$/u.exec(range);
        if (!match) return <T key={range} type="small">{range}</T>;
        const [lower, upper] = bounds[match[2] as keyof typeof bounds];
        return <View key={range} style={composition.rows}>
          <Row style={composition.value}><T type="caption">{match[1]}</T><T type="caption">{match[2]}</T></Row>
          <View aria-hidden style={[composition.track, { backgroundColor: colors.surfaceSubtle }]}>
            <View style={[composition.fill, { width: upper, backgroundColor: colors.selection, borderRightWidth: 1, borderColor: colors.borderStrong }]} />
            <View style={[composition.fill, { width: lower, backgroundColor: colors.actionPrimary }]} />
          </View>
        </View>;
      })}
    </View> : null)}
    <T type="caption">구성 집계에 동의한 참가자 기준</T>
  </>;
}

const bounds = {
  '25% 미만': ['0%', '25%'], '25–50%': ['25%', '50%'], '50–75%': ['50%', '75%'], '75% 이상': ['75%', '100%'],
} satisfies Record<string, [DimensionValue, DimensionValue]>;
const composition = StyleSheet.create({
  rows: { gap: 4 }, label: { fontWeight: '700' }, value: { justifyContent: 'space-between' },
  track: { height: 7, overflow: 'hidden', borderRadius: 4 }, fill: { position: 'absolute', top: 0, bottom: 0, left: 0 },
});

const summaryShape = z.object({
  ...compositionShape,
  currentMembers: z.number(), active30: z.number(), endedBookings: z.number(), attendedBookings: z.number(),
});

export function useCommunityActivity(id: string, enabled = true) {
  const uid = useApp((state) => state.uid);
  return useQuery({
    queryKey: [uid, 'community_activity_summary', id], enabled: Boolean(uid) && enabled,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('community_activity_summary', { group_id: id });
      if (error) throw new Error('모임 활동 현황을 읽지 못했어요.');
      return summaryShape.nullable().parse(data);
    },
  });
}

export function CommunityActivity({ id, showComposition = true }: { id: string; showComposition?: boolean }) {
  const query = useCommunityActivity(id);
  const summary = query.data;
  if (!summary) return query.error ? <ErrorText error={query.error} retry={() => void query.refetch()} /> : null;
  return <>
    <T>최근 30일 활동 {summary.active30}명 / 현재 등록 {summary.currentMembers}명</T>
    <T>실제 참석 {summary.attendedBookings}건 / 유효 확정 예약 {summary.endedBookings}건</T>
    {showComposition && <CompositionSummary ageDistribution={summary.ageDistribution} genderDistribution={summary.genderDistribution} />}
  </>;
}
