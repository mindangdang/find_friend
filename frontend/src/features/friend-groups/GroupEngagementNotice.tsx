import { Badge, Button, ErrorText, NavRow, Row, T } from '@/components/ui';
import { sessionTime } from '@/features/experience-programs/contract';
import { useFriendGroupWrite, type FriendGroup } from './api';

type Engagement = NonNullable<FriendGroup['engagement']>;

export function GroupEngagementNotice({ engagement, controls = false }: { engagement: Engagement; controls?: boolean }) {
  const write = useFriendGroupWrite();
  if (engagement.state === 'ESTABLISHED') return <Badge tone="success">첫 공동 활동 완료</Badge>;
  if (engagement.state === 'ACTIVITY_AGREED') return <Badge tone="success">첫 활동 합의 완료</Badge>;
  if (engagement.state === 'EXPIRED' || engagement.state === 'CLOSED') return <>
    <T>이번 그룹의 소셜링이 끝났어요. 이미 연결된 친구와 유효한 약속은 이어져요.</T>
    <Row style={{ flexWrap: 'wrap' }}>
      <NavRow href="/connections" title="내 친구" icon="users" />
      <NavRow href="/meetings" title="내 약속 및 반환" icon="calendar" />
    </Row>
  </>;
  const hours = Math.max(0, Math.ceil((Date.parse(engagement.deadline) - Date.parse(engagement.serverTime)) / 3_600_000));
  return <>
    <T type="small">{engagement.state === 'EXTENDED' ? '연장된 소셜링' : '초기 소셜링'} · {hours}시간 남음 · {sessionTime(engagement.deadline)}까지</T>
    {controls && engagement.canExtend && <>
      <T type="small">첫 활동을 정하거나 {engagement.extensionQuorum}명이 동의하면 {engagement.extensionHours}시간 더 이야기할 수 있어요.</T>
      {engagement.extensionVotes > 0 && <T type="small">연장 동의 {engagement.extensionVotes}명</T>}
      <Button label={engagement.extensionVoted ? '연장 동의 철회' : engagement.extensionHours + '시간 더 이야기하기'}
        variant="secondary" busy={write.isPending}
        onPress={() => write.mutate({ action: 'extend', body: { id: engagement.room, agree: !engagement.extensionVoted } })} />
      <ErrorText error={write.error} retry={() => write.reset()} />
    </>}
  </>;
}
