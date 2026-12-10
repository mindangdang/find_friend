import { useState } from 'react';
import { Busy, Button, Empty, ErrorText, NavRow, Screen } from '@/components/ui';
import { useFriendGroup } from './api';
import { IntroDeck } from './IntroDeck';
import { IntroSafety } from './IntroSafety';

export function RequiredChatIntro({ room }: { room: string }) {
  const status = useFriendGroup();
  const group = status.data;
  if (status.isPending) return <Screen back><Busy /></Screen>;
  if (status.error) return <Screen back><ErrorText error={status.error} retry={() => void status.refetch()} /></Screen>;
  if (group?.room !== room) return <Screen back><Empty title="볼 수 없는 그룹이에요" /></Screen>;
  if (!group.introRequired) return <Screen back><Busy /></Screen>;
  const initial = Math.max(0, group.intro.findIndex((member) => !member.seen));
  return <Screen back>
    <IntroDeck group={group} room={room} initial={initial} close={() => undefined} />
    <IntroSafety group={group} room={room} />
    <NavRow href="/activities" title="공개 활동 둘러보기" icon="compass" />
  </Screen>;
}

export function ChatMemberIntroductions({ room }: { room: string }) {
  const [view, setView] = useState(false);
  const status = useFriendGroup(view);
  const group = status.data;
  return <>
    <Button label={view ? '멤버 소개 닫기' : '그룹원 소개 카드 보기'} compact variant="ghost" onPress={() => setView(!view)} />
    {view && <>
      {status.isPending && <Busy />}
      <ErrorText error={status.error} retry={() => void status.refetch()} />
      {group?.room === room && group.intro.length > 0 && <IntroDeck group={group} room={room} initial={0} close={() => setView(false)} />}
    </>}
  </>;
}
