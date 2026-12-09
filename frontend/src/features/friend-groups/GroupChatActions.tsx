import { Button, Card, NavRow, Row, T } from '@/components/ui';
import { useGroupActivities } from './api';
import { openGroupPoll } from './group-engagement';

const starters = [
  { label: '주말 일정 묻기', message: '이번 주말에 시간 괜찮은 분 있나요?' },
  { label: '동네 산책 제안', message: '동네에서 가볍게 산책할 분 있나요?' },
  { label: '인사 건네기', message: '안녕하세요! 저는 동네에서 가볍게 같이할 친구를 만나고 싶어요.' },
];

export function GroupChatActions({ room, now, showStarters, draft }: {
  room: string; now: number; showStarters: boolean; draft: (value: string) => void;
}) {
  const activities = useGroupActivities(room);
  const poll = openGroupPoll(activities.data, now);
  return <>
    {poll && <NavRow href={{ pathname: '/my-group', params: { activity: poll.id } }} push
      title={poll.title} subtitle={poll.mine ? '활동 투표와 확정 보기' : '가능 시간 투표하기'} icon="calendar" />}
    {showStarters && <Card>
      <T type="h3">이렇게 말을 걸어 보세요</T>
      <Row style={{ flexWrap: 'wrap' }}>
        {starters.map((item) => <Button key={item.label} label={item.label} compact variant="secondary"
          onPress={() => draft(item.message)} />)}
      </Row>
    </Card>}
  </>;
}
