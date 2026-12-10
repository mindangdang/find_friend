import { useState } from 'react';
import { useActivityReportEvidence } from '@/features/activity-connections/api';
import { CommitmentModeration, PaymentReconciliation } from '@/features/friend-groups/CommitmentModeration';
import { useFriendCommitmentReviews, usePaymentReviewQueue } from '@/features/friend-groups/commitment-api';
import { Badge, Busy, Button, Card, Empty, ErrorText, Heading, Row, Screen, T } from '@/components/ui';
import { mockMode } from '@/lib/config';
import { useCommand, useData } from '@/lib/api';

export default function Moderation() {
  const result = useData('moderation');
  const groupReviews = useFriendCommitmentReviews(Boolean(result.data));
  const payments = usePaymentReviewQueue(!mockMode && Boolean(result.data));
  const update = useCommand();
  const review = (action: 'review_report' | 'review_dispute' | 'review_no_show', id: string, decision?: string) =>
    update.mutate({ action, body: { id, decision } });
  return <Screen back>
    <Heading title="관리자 검토" subtitle="신고, 보증금 이의제기, 미인증 참석 기록을 검토해요." />
    <ErrorText error={update.error} />
    {result.isPending ? <Busy /> : result.error ? <ErrorText error={result.error} retry={() => void result.refetch()} /> :
      result.data && <>
        <CommitmentModeration queue={groupReviews} />
        {!mockMode && <PaymentReconciliation queue={payments} />}
        {groupReviews.isSuccess && !groupReviews.data.length && (mockMode || (payments.isSuccess && !payments.data.length)) && !result.data.reports.length &&
          !result.data.disputes.length && !result.data.noShows?.length && <Empty title="검토할 요청이 없어요" />}
        {result.data.reports.map((item) => <Card key={item.id}><Badge icon="flag">신고</Badge><T>{item.reason}</T>
          {item.storyEvidence ? <T type="small">{item.storyEvidence}</T> : null}
          {item.storyEvidence ? null : <ActivityEvidence id={item.id} />}
          <Row style={{ flexWrap: 'wrap' }}>
            <Button label="검토 완료" variant="secondary" compact disabled={update.isPending} onPress={() => review('review_report', item.id, 'RESOLVED')} />
            <Button label="기각" variant="ghost" compact disabled={update.isPending} onPress={() => review('review_report', item.id, 'DISMISSED')} />
            {item.target_user ? <Button label="계정 제한" variant="danger" compact disabled={update.isPending} onPress={() => review('review_report', item.id, 'RESTRICT')} /> : null}
          </Row>
        </Card>)}
        {result.data.disputes.map((item) => <Card key={item.id}><Badge tone="attention" icon="file-text">이의제기</Badge><T>{item.reason}</T>
          <Row>
            <Button label="수락 및 환불" variant="secondary" compact disabled={update.isPending} onPress={() => review('review_dispute', item.id, 'RESOLVED')} />
            <Button label="기각" variant="ghost" compact disabled={update.isPending} onPress={() => review('review_dispute', item.id, 'REJECTED')} />
          </Row>
        </Card>)}
        {result.data.noShows?.map((item) => <Card key={item.id}><Badge tone="attention" icon="clock">미참석 심사</Badge><T>{item.title}</T>
          <Button label="노쇼 확정" variant="ghost" compact disabled={update.isPending} onPress={() => review('review_no_show', item.id)} />
        </Card>)}
      </>}
  </Screen>;
}

function ActivityEvidence({ id }: { id: string }) {
  const [show, setShow] = useState(false);
  const evidence = useActivityReportEvidence(id, show);
  return <>
    <Button label={show ? '대화 증거 접기' : '활동 대화 증거 확인'} variant="ghost" compact onPress={() => setShow(!show)} />
    {show && (evidence.isPending ? <Busy /> : evidence.error ? <ErrorText error={evidence.error} /> :
      <T selectable type="small">{evidence.data ?? '첨부된 활동 대화가 없어요.'}</T>)}
  </>;
}
