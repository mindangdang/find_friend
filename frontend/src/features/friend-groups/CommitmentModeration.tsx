import { useState } from 'react';
import { Badge, Busy, Button, Card, ErrorText, Row, T } from '@/components/ui';
import { sessionTime } from '@/features/experience-programs/contract';
import { useFriendCommitmentReviews, useFriendCommitmentReviewWrite, type FriendReviewDecision } from './commitment-api';

const actions = [
  ['CONFIRMED_ATTENDANCE', '참석 확인 및 모의 반환'],
  ['REFUND', '모의 반환'],
  ['REJECTED', '반환 요청 기각'],
] as const;

export function CommitmentModeration({ queue }: { queue: ReturnType<typeof useFriendCommitmentReviews> }) {
  const write = useFriendCommitmentReviewWrite();
  const [selection, setSelection] = useState<{ id: string; person: string; decision: FriendReviewDecision }>();
  if (queue.isPending) return <Busy />;
  return <>
    <ErrorText error={queue.error ?? write.error} retry={queue.error ? () => void queue.refetch() : undefined} />
    {queue.data?.map((item) => <Card key={item.activity + item.person}>
      <Badge tone="attention" icon="clock">친구 그룹 모의 보증금 심사</Badge>
      <T>{item.title} · {item.name}</T>
      <T type="small">{sessionTime(item.startsAt)}</T>
      <T>{item.reviewReason || '체크인 시간이 지났어요.'}</T>
      <Row style={{ flexWrap: 'wrap' }}>
        {actions.map(([decision, label]) => {
          const selected = selection?.id === item.activity && selection.person === item.person && selection.decision === decision;
          const body = { id: item.activity, person: item.person, decision };
          return <Button key={decision} label={selected ? label + ' 확인' : label} compact busy={write.isPending}
            variant={selected && decision === 'REJECTED' ? 'danger' : 'secondary'}
            onPress={() => selected ? write.mutate(body, { onSuccess: () => setSelection(undefined) }) : setSelection(body)} />;
        })}
      </Row>
    </Card>)}
  </>;
}
