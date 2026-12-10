import { useState } from 'react';
import { Badge, Busy, Button, Card, ErrorText, Row, T } from '@/components/ui';
import { paymentStateLabel } from '@/lib/pilot-payment';
import { money, sessionTime } from '@/features/experience-programs/contract';
import { useFriendCommitmentReviews, useFriendCommitmentReviewWrite, usePaymentReconciliation, usePaymentReviewQueue, type FriendReviewDecision } from './commitment-api';

const actions = [
  ['CONFIRMED_ATTENDANCE', '참석 확인 및 반환'],
  ['REFUND', '보증금 반환'],
  ['REJECTED', '반환 요청 기각'],
] as const;

export function CommitmentModeration({ queue }: { queue: ReturnType<typeof useFriendCommitmentReviews> }) {
  const write = useFriendCommitmentReviewWrite();
  const [selection, setSelection] = useState<{ id: string; person: string; decision: FriendReviewDecision }>();
  if (queue.isPending) return <Busy />;
  return <>
    <ErrorText error={queue.error ?? write.error} retry={queue.error ? () => void queue.refetch() : undefined} />
    {queue.data?.map((item) => <Card key={item.activity + item.person}>
      <Badge tone="attention" icon="clock">{item.mock ? '친구 그룹 모의 보증금 심사' : '활동 보증금 심사'}</Badge>
      <T>{item.title} · {item.name}</T>
      <T type="small">{sessionTime(item.startsAt)}</T>
      <T>{item.reviewReason || '체크인 시간이 지났어요.'}</T>
      <Row style={{ flexWrap: 'wrap' }}>
        {actions.map(([decision, label]) => {
          const selected = selection?.id === item.activity && selection.person === item.person && selection.decision === decision;
          const body = { id: item.activity, person: item.person, decision };
          return <Button key={decision} label={(selected ? label + ' 확인' : label) + (item.mock && decision !== 'REJECTED' ? ' (모의)' : '')} compact busy={write.isPending}
            variant={selected && decision === 'REJECTED' ? 'danger' : 'secondary'}
            onPress={() => selected ? write.mutate(body, { onSuccess: () => setSelection(undefined) }) : setSelection(body)} />;
        })}
      </Row>
    </Card>)}
  </>;
}


export function PaymentReconciliation({ queue }: { queue: ReturnType<typeof usePaymentReviewQueue> }) {
  const reconcile = usePaymentReconciliation();
  if (queue.isPending) return <Busy />;
  return <>
    <ErrorText error={queue.error ?? reconcile.error} retry={queue.error ? () => void queue.refetch() : undefined} />
    {queue.data?.map((item) => <Card key={item.id}>
      <Badge tone="attention">{paymentStateLabel[item.state]}</Badge>
      <T>{money(item.amount)} · {sessionTime(item.startedAt)}</T>
      <T type="small" selectable>거래 번호 {item.id}</T>
      {item.reviewReason ? <T>{item.reviewReason}</T> : null}
      {(item.state === 'REFUND_FAILED' || item.state === 'PAYMENT_REVIEW') && <Button label="결제사 상태 재조회 요청"
        variant="secondary" compact busy={reconcile.isPending} onPress={() => reconcile.mutate(item.id)} />}
      {reconcile.variables === item.id && reconcile.isSuccess && <T type="small" accessibilityLiveRegion="polite">
        {reconcile.data ? '조회 요청을 접수했어요. 결제사 확인 후 상태가 갱신돼요.' : '거래 상태가 바뀌었어요. 목록을 새로고침해 주세요.'}
      </T>}
    </Card>)}
  </>;
}
