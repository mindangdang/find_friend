import { hybridEnabled, peopleHref } from '@/features/people-discovery/api';
import { Badge, Button, Card, Empty, ErrorText, Heading, NavRow, Row, Screen, Skeleton, T } from '@/components/ui';
import { v81Enabled } from '@/features/experience-programs/contract';
import { dateLabel } from '@/lib/format';
import { useData } from '@/lib/api';
import { useRelationshipWrite, useVerifiedFriends } from './api';

export default function FriendsTab() {
  const self = useData('self');
  const friends = useVerifiedFriends();
  const write = useRelationshipWrite();
  return <Screen location={self.data?.region}>
    <Heading title="친구" subtitle="동네에서 함께 만났던 사람들" />
    {hybridEnabled && <NavRow href={peopleHref('friends')} title="만난 친구 검색" icon="search" />}
    <Row style={{ flexWrap: 'wrap' }}>
      <NavRow href="/groups" title="내 그룹과 Journey" icon="layers" />
      {v81Enabled && <NavRow href="/experiences" title="함께할 체험 고르기" icon="calendar" />}
      <NavRow href="/settings?section=privacy" title="차단 관리" icon="shield" />
    </Row>
    {friends.isPending && <Skeleton />}
    <ErrorText error={friends.error ?? write.error} retry={() => void friends.refetch()} />
    {friends.data?.map((friend) => <Card key={friend.id}>
      <Row style={{ flexWrap: 'wrap' }}><T type="h3">{friend.nickname}</T>
        {friend.mutual && <Badge icon="repeat" tone="success">서로 다시 만나고 싶어요</Badge>}</Row>
      <T type="small">최근 만남 · {dateLabel(friend.lastMetAt)}</T>
      <Button label={friend.myInterest ? '내 재만남 의향 지우기' : '나도 다시 만나고 싶어요'} variant="secondary" icon="heart"
        busy={write.isPending} onPress={() => write.mutate({ action: 'interest', body: { peer: friend.id, enabled: !friend.myInterest } })} />
      {friend.mutual && friend.canDiscover && <NavRow
        href={{ pathname: '/meeting-opportunities', params: { person: friend.id } }} title="다음 활동 같이하기" icon="calendar" />}
      {friend.mutual && friend.groups.map((group) => <NavRow key={group.id}
        href={{ pathname: '/lightning-new', params: { groupId: group.id, target: friend.id } }} title={group.name + ' · 번개약속'} icon="zap" />)}
    </Card>)}
    {!friends.isPending && !friends.error && !friends.data?.length && <Empty title="아직 함께 체크인한 친구가 없어요" icon="users">
      <NavRow href="/meetings" title="내 약속 확인" icon="calendar" />
    </Empty>}
  </Screen>;
}
