import { router, useLocalSearchParams } from 'expo-router';
import { randomUUID } from 'expo-crypto';
import { useState } from 'react';
import { Badge, Busy, Button, Card, colors, Empty, ErrorText, Heading, Row, Screen, T } from '@/components/ui';
import { useCommand, useData } from '@/lib/api';
import { mockMode } from '@/lib/config';
import { depositLabels, won } from '@/lib/format';
import type { Meeting } from '@/lib/types';

export default function Payment() {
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
  return <Screen back>
    <Heading title="참석 보증금" subtitle={m.title} />
    <Card>
      {mockMode && <Badge tone="warm" icon="shield">테스트 결제</Badge>}
      <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <T type="h2">{won(m.amount)}</T>{m.myDeposit && <Badge>{depositLabels[m.myDeposit]}</Badge>}
      </Row>
      <T color={colors.muted}>약속에 참석해 체크인을 마치면 전액 반환돼요. 취소 시에는 약속 시작 24시간 전까지 전액 반환돼요.</T>
      {mockMode ? <T color={colors.green}>결제 수단 없이 테스트 보증금을 예치할 수 있어요.</T> : <T>테스트 결제 환경이 필요해요.</T>}
      <ErrorText error={update.error ?? (failed ? '테스트 결제가 실패했어요. 다시 예치할 수 있어요.' : null)} />
      {mockMode && (m.myDeposit === 'UNPAID' || failed) && <>
        <Button label={failed ? '테스트 결제 재시도' : '테스트 보증금 예치'} icon="shield" busy={update.isPending} onPress={() => charge()} />
        <Button label="실패 흐름 테스트" variant="ghost" compact disabled={update.isPending} onPress={() => charge(true)} />
      </>}
      {m.myDeposit === 'HELD' && <Button label="약속으로 돌아가기" icon="check" onPress={() => router.canGoBack() ? router.back() : router.replace({ pathname: '/meeting/[id]', params: { id } })} />}
    </Card>
  </Screen>;
}
