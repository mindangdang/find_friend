import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { idSchema } from '@/infrastructure/supabase/contracts';
import { FriendSituations } from '@/features/situations/FriendSituations';
import { peopleHref } from '@/features/people-discovery/api';
import { Badge, Button, Card, Empty, ErrorText, Heading, NavRow, Row, Screen, Skeleton, T } from '@/components/ui';
import { dateLabel } from '@/lib/format';
import { useData } from '@/lib/api';
import { useRelationshipWrite, useVerifiedFriends } from './api';

export default function FriendsTab() {
  const params = useLocalSearchParams<{ person?: string }>();
  const person = idSchema.safeParse(params.person).data;
  const self = useData('self');
  const friends = useVerifiedFriends();
  const write = useRelationshipWrite();
  const [localNews, setLocalNews] = useState(false);
  const entries = friends.data?.filter((friend) => !person || friend.id === person);
  return <Screen location={self.data?.region}>
    <Heading title="친구" subtitle="동네에서 함께 만났던 사람들" />
    <NavRow href={peopleHref('friends')} title="만난 친구 검색" icon="search" />
    <Row style={{ flexWrap: 'wrap' }}>
      <NavRow href="/friend-invites?kind=groups" title="받은 그룹 초대" icon="mail" />
      <NavRow href="/groups" title="내 그룹과 Journey" icon="layers" />
      <NavRow href="/experiences" title="함께할 체험 고르기" icon="calendar" />
      <NavRow href="/settings?section=privacy" title="차단 관리" icon="shield" />
    </Row>
    <Button label={localNews ? '동네 소식 접기' : '동네 소식과 지도'} variant="secondary" icon="map" onPress={() => setLocalNews(!localNews)} />
    {localNews && self.data && <Card>
      <NavRow href="/friends" title="가까운 친구 지도 열기" icon="map" />
      <NavRow href="/story" title="스토리 올리기" icon="message-circle" />
      <NavRow href="/people-and-activities" title="활동과 스토리에서 사람 만나기" icon="compass" />
      <FriendSituations me={self.data} />
    </Card>}
    {friends.isPending && <Skeleton />}
    <ErrorText error={friends.error ?? write.error} retry={() => void friends.refetch()} />
    {person ? <NavRow href="/connections" title="모든 친구 보기" icon="users" /> : null}
    {entries?.map((friend) => <Card key={friend.id}>
      <Row style={{ flexWrap: 'wrap' }}><T type="h3">{friend.nickname}</T>
        {friend.mutual && <Badge icon="repeat" tone="success">서로 다시 만나고 싶어요</Badge>}</Row>
      <T type="small">최근 만남 · {dateLabel(friend.lastMetAt)}</T>
      <Button label={friend.myInterest ? '내 재만남 의향 지우기' : '나도 다시 만나고 싶어요'} variant="secondary" icon="heart"
        busy={write.isPending} onPress={() => write.mutate({ action: 'interest', body: { peer: friend.id, enabled: !friend.myInterest } })} />
      {friend.mutual && friend.canDiscover && <NavRow
        href={{ pathname: '/meeting-opportunities', params: { person: friend.id } }} title="다음 활동 같이하기" icon="calendar" />}
      <NavRow href={{ pathname: '/joint-experience', params: { scope: 'friends', peer: friend.id } }}
        title="함께할 프로그램 추천" icon="compass" />
      {friend.mutual && friend.groups.map((group) => <NavRow key={group.id}
        href={{ pathname: '/lightning-new', params: { groupId: group.id, target: friend.id } }} title={group.name + ' · 번개약속'} icon="zap" />)}
    </Card>)}
    {!friends.isPending && !friends.error && !entries?.length && <Empty title="아직 함께 체크인한 친구가 없어요" icon="users">
      <NavRow href="/meetings" title="내 약속 확인" icon="calendar" />
    </Empty>}
  </Screen>;
}
