import { router } from 'expo-router';
import { useState } from 'react';
import { Button, Card, Heading, T } from '@/components/ui';
import { observeSocialEngagement } from '@/lib/product-observation';
import { useFriendCommitment } from './commitment-api';

export function PostActivityActions({ id, finished }: { id: string; finished: boolean }) {
  const receipt = useFriendCommitment(id, finished);
  const [dismissed, setDismissed] = useState(false);
  if (!finished || dismissed || receipt.isError || !receipt.data?.attendance) return null;
  const points = receipt.data.pointsEarned;
  function select(choice: 'interest' | 'joint' | 'next') {
    observeSocialEngagement('post_activity_action_selected', 'activity_completed', choice, undefined, id);
    if (choice === 'next') router.push({ pathname: '/my-group', params: { section: 'activity' } });
    else router.push({ pathname: '/social-action', params: { intent: choice, source: 'activity_completed' } });
  }
  return <Card>
    <Heading title="함께한 활동을 이어가 볼까요?" />
    {typeof points === 'number' && points > 0 && <T type="small">이번 참석 보상 +{points}P</T>}
    {receipt.data.deposit && <T type="small">이 화면의 내 참가 내역에서 보증금 반환 상태를 확인할 수 있어요.</T>}
    <Button label="호감 메시지 쓰기" variant="secondary" onPress={() => select('interest')} />
    <Button label="다음 활동 공동 참여 요청" variant="secondary" onPress={() => select('joint')} />
    <Button label="우리 그룹과 다음 활동 정하기" variant="secondary" onPress={() => select('next')} />
    <Button label="나중에 하기" variant="ghost" onPress={() => setDismissed(true)} />
  </Card>;
}
