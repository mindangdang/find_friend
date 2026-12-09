import { useState } from 'react';
import { Button, Card, ErrorText, Heading, Row } from '@/components/ui';
import { IntroCard } from './IntroCard';
import { useFriendGroupWrite, type FriendGroup } from './api';

export function IntroDeck({ group, room, initial, close }: { group: FriendGroup; room: string; initial: number; close: () => void }) {
  const write = useFriendGroupWrite();
  const [peer, setPeer] = useState(group.intro[initial]?.id);
  const position = group.intro.findIndex((member) => member.id === peer);
  const index = position >= 0 ? position : Math.max(0, group.intro.findIndex((member) => !member.seen));
  const current = group.intro[index];
  if (!current) return <Button label="그룹으로 가기" onPress={close} />;
  return <Card>
    <Heading title="그룹원 소개" subtitle={`${index + 1} / ${group.intro.length}`} />
    <IntroCard person={current} />
    <ErrorText error={write.error} />
    <Row style={{ flexWrap: 'wrap' }}>
      <Button label="이전 카드" compact variant="secondary" disabled={write.isPending || index === 0}
        onPress={() => setPeer(group.intro[index - 1].id)} />
      <Button label={index + 1 === group.intro.length ? '소개 확인 마치기' : '다음 멤버 보기'} busy={write.isPending}
      onPress={() => write.mutate({ action: 'review', body: { id: room, peer: current.id } }, { onSuccess: () => {
        const next = group.intro[index + 1];
        if (next) setPeer(next.id); else close();
      } })} />
    </Row>
    <Button label="나중에 이어보기" compact variant="ghost" disabled={write.isPending} onPress={close} />
  </Card>;
}

