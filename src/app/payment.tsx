import { router, useLocalSearchParams } from 'expo-router';
import { randomUUID } from 'expo-crypto';
import { useState } from 'react';
import { Badge, Busy, Button, Card, useColors, Empty, ErrorText, Heading, Row, Screen, T } from '@/components/ui';
import { useCommand, useData } from '@/lib/api';
import { appName, mockMode } from '@/lib/config';
import { dateLabel, depositLabels, won } from '@/lib/format';
import type { Meeting } from '@/lib/types';

export default function Payment() {
  const colors = useColors();
  const { id } = useLocalSearchParams<{ id: string }>();
  const meeting = useData<Meeting | null>('meeting', { id }, Boolean(id));
  const update = useCommand();
  const [key, setKey] = useState(randomUUID);
  if (meeting.isPending) return <Screen back><Busy /></Screen>;
  if (meeting.error) return <Screen back><ErrorText error={meeting.error} retry={() => void meeting.refetch()} /></Screen>;
  if (!meeting.data) return <Screen back><Empty title="열 수 없는 약속이에요" /></Screen>;
  const m = meeting.data;
  const failed = m.myDeposit === 'FAILED';
  const charge = (fail = false) => update.mutate({ action: 'pay', body: { meetingId: id, key, fail } }, {
    onSuccess: ({ status }) => { if (status === 'FAILED') setKey(randomUUID()); },
  });
  const canPay = mockMode && (m.myDeposit === 'UNPAID' || failed);
  return <Screen back pageWidth={570} dock={canPay ? <Button label={failed ? '테스트 결제 재시도' : '테스트 보증금 예치'}
    icon="shield" busy={update.isPending} onPress={() => charge()} /> : undefined}>
    <Heading title="참석 보증금" subtitle={m.title} />
    <Card style={{ borderTopWidth: 3, borderTopColor: colors.actionPrimary }}>
      <Row style={{ flexWrap: 'wrap' }}>
        {mockMode && <Badge icon="tool">테스트 결제</Badge>}
        <Badge tone={failed ? 'attention' : 'strong'}>{m.myDeposit ? depositLabels[m.myDeposit] : '예치 대상 아님'}</Badge>
      </Row>
      <T type="hero">{won(m.amount)}</T>
      <T color={colors.textSecondary}>약속에 참석하고 체크인하면 전액 돌려받는 노쇼 방지 보증금이에요. {appName} 이용은 무료예요.</T>
    </Card>
    <Card>
      <T type="h3">전액 반환 조건</T>
      <T>현장에서 GPS 체크인을 완료하거나 아래 기한까지 참석을 취소해 주세요.</T>
      {m.cancelUntil && <Row style={{ alignItems: 'flex-start' }}>
        <T style={{ fontWeight: '800', flex: 1 }}>전액 환불 취소 기한</T><T style={{ flexShrink: 1 }}>{dateLabel(m.cancelUntil)}</T>
      </Row>}
      {mockMode && <T type="small" color={colors.textSecondary}>테스트 환경에서는 결제 수단을 사용하지 않아요.</T>}
    </Card>
    <ErrorText error={update.error ?? (failed ? '테스트 결제가 실패했어요. 다시 예치할 수 있어요.' : null)} />
    {canPay && <Button label="실패 흐름 테스트" variant="ghost" compact disabled={update.isPending} onPress={() => charge(true)} />}
    {m.myDeposit === 'HELD' && <Button label="약속으로 돌아가기" icon="check" onPress={() => router.canGoBack() ?
      router.back() : router.replace({ pathname: '/meeting/[id]', params: { id } })} />}
  </Screen>;
}
