import { Avatar } from '@/components/photos';
import { Button, Card, Empty, ErrorText, Heading, NavRow, Row, Skeleton, T } from '@/components/ui';
import { useFriendGroup } from '@/features/friend-groups/api';
import { useData } from '@/lib/api';
import { conversationHref, useIntroductions, useMatchedFriends, useParticipantBoard } from './api';

export type EligiblePeer = {
  id: string; nickname: string; photo?: string | null; scope: 'friend_group' | 'matched' | 'program';
  scopeId: string; chatId?: string | null; detail?: string;
};

export function EligiblePeerPicker({ intent, cohort, choose }: {
  intent: 'interest' | 'joint'; cohort?: string; choose: (peer: EligiblePeer) => void;
}) {
  const self = useData('self').data;
  const group = useFriendGroup();
  const friends = useMatchedFriends();
  const inbox = useIntroductions();
  const board = useParticipantBoard('program', cohort ?? '', 'confirmed', 0, Boolean(cohort));
  const pending = new Set(inbox.data?.filter((item) => item.state === 'PENDING').map((item) => item.peer));
  const accountGroup = !group.error && group.data?.state === 'ACTIVE' && !group.data.introRequired ? group.data : undefined;
  const room = accountGroup?.room;
  const matched = friends.error ? [] : friends.data ?? [];
  const entries = new Map<string, EligiblePeer>();

  for (const friend of matched) {
    if (intent === 'joint' && !friend.jointAllowed) continue;
    entries.set(friend.id, { ...friend, scope: 'matched', scopeId: friend.introductionId, detail: '내 친구' });
  }
  if (room) {
    for (const member of accountGroup.members) {
      if (entries.has(member.id) || !member.receive || (intent === 'interest' && (pending.has(member.id) || member.connected))) continue;
      const intro = accountGroup.intro.find((person) => person.id === member.id);
      const detail = [intro?.age && intro.age + '세', accountGroup.identity?.title ?? '현재 친구 그룹',
        accountGroup.identity?.interests.slice(0, 2).join(' · ')].filter(Boolean).join(' · ');
      entries.set(member.id, { id: member.id, nickname: member.name, photo: intro?.photo,
        scope: 'friend_group', scopeId: room, detail });
    }
  }
  if (cohort && !board.error && board.data?.open) {
    for (const participant of board.data.people) {
      if (participant.id === self?.id) continue;
      // This scope also covers people whose seat is already confirmed.
      entries.set(participant.id, { ...participant, scope: 'program', scopeId: cohort,
        detail: [participant.age && participant.age + '세', ...participant.interests.slice(0, 2), '이 활동 참가자'].filter(Boolean).join(' · ') });
    }
  }
  const loading = group.isPending || friends.isPending || (intent === 'interest' && inbox.isPending) || (Boolean(cohort) && board.isPending);
  return <>
    <Heading title={intent === 'interest' ? '호감 메시지를 보낼 사람' : '함께할 사람 고르기'} />
    {loading && <Skeleton />}
    <ErrorText error={group.error ?? friends.error ?? (intent === 'interest' ? inbox.error : board.error)} />
    {!loading && entries.size === 0 && <Empty title="지금 선택할 수 있는 상대가 없어요" icon="users">
      <NavRow href="/" title="친구 그룹 상태 확인" icon="home" />
      <NavRow href="/activities" title="공개 활동 둘러보기" icon="calendar" />
    </Empty>}
    {!loading && Array.from(entries.values()).map((person) => <Card key={person.id}>
      <Row>
        <Avatar path={person.photo} name={person.nickname} size={40} />
        {intent === 'interest' && person.scope === 'matched' ? (
          person.chatId ? <NavRow href={conversationHref('private', person.chatId)} title={person.nickname + '님과 개인 대화'} subtitle={person.detail} icon="message-circle" /> : null
        ) : <Button label={person.nickname} variant="secondary" onPress={() => choose(person)} />}
      </Row>
      {person.detail ? <T type="small">{person.detail}</T> : null}
    </Card>)}
  </>;
}
