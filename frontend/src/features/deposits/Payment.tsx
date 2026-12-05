import { router, useLocalSearchParams } from 'expo-router';
import { randomUUID } from 'expo-crypto';
import { useState } from 'react';
import { Badge, Busy, Button, Card, Choice, Empty, ErrorText, Heading, Row, Screen, T, useColors } from '@/components/ui';
import { useApp } from '@/lib/api';
import { mockMode } from '@/lib/config';
import { dateLabel, depositLabels, won } from '@/lib/format';
import type { Meeting } from '@/lib/types';
import { useMeeting, useMeetingCommand } from '@/features/meetings/api';
import { meetingActions } from '@/features/meetings/state';

export default function Payment() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const result = useMeeting(id);
  if (result.isPending) return <Screen back><Busy /></Screen>;
  if (result.error) return <Screen back><ErrorText error={result.error} retry={() => void result.refetch()} /></Screen>;
  if (!result.data) return <Screen back><Empty title="열 수 없는 약속이에요" /></Screen>;
  return <PaymentReview key={result.data.id + ':' + result.data.version} meeting={result.data} />;
}

function PaymentReview({ meeting: m }: { meeting: Meeting }) {
  const colors = useColors();
  const uid = useApp((state) => state.uid);
  const update = useMeetingCommand();
  const [consent, setConsent] = useState(false);
  const [key, setKey] = useState(randomUUID);
  const failed = m.myDeposit === 'FAILED';
  const statusTone = failed || m.myDeposit === 'FORFEITED' ? 'danger'
    : m.myDeposit === 'HELD' || m.myDeposit === 'REFUNDED' ? 'success'
    : m.myDeposit === 'UNPAID' ? 'neutral' : 'warning';
  const { canDeposit } = meetingActions(m, uid);
  const charge = (fail = false) => update.mutate({
    action: 'consent_and_pay', body: { meetingId: m.id, version: m.version, consent: true, key, fail },
  }, { onSuccess: ({ status }) => { if (status === 'FAILED') setKey(randomUUID()); } });
  return <Screen back pageWidth={570} dock={canDeposit && mockMode ?
    <Button label={failed ? '테스트 보증금 다시 예치' : '동의하고 테스트 보증금 예치'}
      icon="shield" disabled={!consent} busy={update.isPending} onPress={() => charge()} /> : undefined}>
    <Heading title="참석 보증금" subtitle={m.title} />
    <Card>
      <Row style={{ flexWrap: 'wrap' }}>
        {mockMode && <Badge icon="tool">테스트 결제</Badge>}
        {m.myDeposit && <Badge tone={statusTone}>{depositLabels[m.myDeposit]}</Badge>}
      </Row>
      <T type="hero">{won(m.amount)}</T>
      <T type="h3">{m.place}</T>
      <T color={colors.textSecondary}>{m.address}</T>
      <T>{dateLabel(m.startsAt)}</T>
      {m.payUntil ? <T type="small" color={colors.textSecondary}>예치 마감 {dateLabel(m.payUntil)}</T> : null}
    </Card>
    <Card>
      <T type="h3">보증금을 돌려받는 방법</T>
      <T>현장에서 GPS 체크인을 완료하면 전액을 돌려받아요. 참석이 어렵다면 {dateLabel(m.cancelUntil)}까지 취소해 주세요.</T>
      <T color={colors.textSecondary}>기한 이후 취소하거나 체크인을 완료하지 못하면 운영자가 확인해요.</T>
      {mockMode && <T type="small" color={colors.textSecondary}>테스트 예치에는 결제 수단을 사용하지 않아요.</T>}
      {canDeposit && !mockMode && <T>보증금 결제를 준비하고 있어요.</T>}
      {canDeposit && mockMode && <Choice label="참석과 보증금 반환 조건에 동의해요" active={consent} icon="check"
        onPress={() => setConsent(!consent)} />}
    </Card>
    <ErrorText error={update.error ?? (failed ? '테스트 결제가 실패했어요. 다시 예치할 수 있어요.' : null)} />
    {canDeposit && mockMode && <Button label="실패 흐름 테스트" variant="ghost" compact disabled={!consent || update.isPending} onPress={() => charge(true)} />}
    {m.myDeposit === 'HELD' && <Button label="약속으로 돌아가기" icon="check" onPress={() => router.canGoBack() ?
      router.back() : router.replace({ pathname: '/meeting/[id]', params: { id: m.id } })} />}
  </Screen>;
}
