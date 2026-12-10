import { useState } from 'react';
import { Button, Card, ErrorText, Heading, NavRow, Row } from '@/components/ui';
import { useApp } from '@/lib/api';
import { IntroCard } from './IntroCard';
import { useFriendGroupWrite, type FriendGroup } from './api';

export function IntroDeck({ group, room, initial, close }: { group: FriendGroup; room: string; initial: number; close: () => void }) {
  const write = useFriendGroupWrite();
  const [peer, setPeer] = useState(group.intro[initial]?.id);
  const [ready, setReady] = useState<string>();
  const position = group.intro.findIndex((member) => member.id === peer);
  const index = position >= 0 ? position : Math.max(0, group.intro.findIndex((member) => !member.seen));
  const current = group.intro[index];
  const photoKey = current?.id + ':' + current?.photo;
  if (!current) {
    if (!group.introRequired) return <Button label="그룹으로 가기" onPress={close} />;
    return <Card>
      <Heading title="그룹원 소개를 불러올 수 없어요" subtitle={group.profileReady
        ? '화면을 다시 열어 주세요.'
        : '인증된 사진과 기본 정보를 확인한 뒤 소개를 이어볼 수 있어요.'} />
      {!group.profileReady && <NavRow href="/settings?section=profile" title="프로필 설정 열기" icon="user" />}
    </Card>;
  }
  return <Card>
    <Heading title="그룹원 소개" subtitle={`${index + 1} / ${group.intro.length}`} />
    <IntroCard key={photoKey} person={current}
      onPhotoReady={group.introRequired ? (loaded) => setReady(loaded ? photoKey : undefined) : undefined} />
    <ErrorText error={write.error} />
    <Row style={{ flexWrap: 'wrap' }}>
      <Button label="이전 카드" compact variant="secondary" disabled={write.isPending || index === 0}
        onPress={() => setPeer(group.intro[index - 1].id)} />
      <Button label={index + 1 === group.intro.length ? '소개 확인 마치기' : '다음 멤버 보기'} busy={write.isPending}
        disabled={group.introRequired && !current.seen && ready !== photoKey}
        onPress={() => {
          const uid = useApp.getState().uid;
          // Updating the shared status can unmount the deck before the review mutation finishes.
          void write.mutateAsync({ action: 'review', body: { id: room, peer: current.id } }).then((updated) => {
            if (uid !== useApp.getState().uid) return;
            if (group.introRequired && !updated.introRequired) { close(); return; }
            const next = group.intro[index + 1];
            if (next) setPeer(next.id); else close();
          }, () => undefined);
        }} />
    </Row>
    {!group.introRequired && <Button label="나중에 이어보기" compact variant="ghost" disabled={write.isPending} onPress={close} />}
  </Card>;
}

