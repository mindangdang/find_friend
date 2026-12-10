import { router } from 'expo-router';
import { useState } from 'react';
import { Avatar } from '@/components/photos';
import { Button, Card, Choice, ErrorText, Field, Heading, NavRow, Row, T } from '@/components/ui';
import { conversationHref, useMatchedFriends } from '@/features/activity-connections/api';
import { useCommand, useData } from '@/lib/api';
import { ActivityForm } from './ActivityForm';
import { occupations, useFriendAction, useFriendGroupWrite, useFriendWallet, type FriendGroup } from './api';
import { FriendActivities, GroupPrograms } from './FriendGroupActivities';
import { IntroSafety } from './IntroSafety';
import { PrivacyChoices } from './MatchPreferences';

export function GroupWorkspace({ group, room, leaving, leaveError, onLeave }: {
  group: FriendGroup; room: string; leaving: boolean; leaveError: unknown; onLeave: (rematch: boolean) => void;
}) {
  const [peer, setPeer] = useState<string>();
  const [member, setMember] = useState<string>();
  const [settings, setSettings] = useState(false);
  const [leave, setLeave] = useState<'leave' | 'rematch'>();
  const [message, setMessage] = useState<string>();
  const groupWrite = useFriendGroupWrite();
  const action = useFriendAction();
  const groups = useCommand();
  const wallet = useFriendWallet();
  const clock = useData('self').data?.now;
  const groupSize = group.members.length + 1;
  const selected = group.members.find((person) => person.id === member);
  const selectedIntro = group.intro.find((person) => person.id === member);
  const matched = useMatchedFriends(selected?.connected === true);
  const friend = matched.data?.find((item) => item.id === member);
  const maySpend = (cost: number | undefined) => cost != null && (wallet.data?.balance ?? 0) >= cost;
  return <>
    <Card>
      <Heading title="그룹원과 이어가기" />
      <Row style={{ flexWrap: 'wrap' }}>
        {group.members.map((person) => <Row key={person.id}>
          <Avatar path={group.intro.find((intro) => intro.id === person.id)?.photo} name={person.name} size={28} />
          <Choice label={person.name} active={member === person.id}
            onPress={() => { setMember(member === person.id ? undefined : person.id); setPeer(undefined); setMessage(undefined); action.reset(); }} />
        </Row>)}
      </Row>
      {selected && <>
        <Row>
          <Avatar path={selectedIntro?.photo} name={selected.name} size={48} />
          <T>{[selectedIntro?.age ? selectedIntro.age + '세' : undefined, selectedIntro?.gender, selectedIntro?.region,
            selectedIntro?.occupation ? occupations[selectedIntro.occupation] : undefined].filter(Boolean).join(' · ')}</T>
        </Row>
        {selected.connected ? <>
          {friend?.chatId ? <NavRow href={conversationHref('private', friend.chatId)} title="개인 대화 열기" icon="message-circle" /> : null}
          {selected.receive && <>
            {peer !== selected.id && <Button label="2인 활동 작성하기" variant="secondary" onPress={() => setPeer(selected.id)} />}
            <T type="small">서로 관심을 확인했어요. 2인 활동을 무료로 제안할 수 있어요.</T>
          </>}
        </> : selected.receive && <>
          {!action.isSuccess && (message === undefined ?
            <Button label="호감 메시지 쓰기" variant="secondary" onPress={() => setMessage('')} /> : <>
              <Field label="호감 메시지" value={message} onChangeText={setMessage} maxLength={160} multiline />
              <T type="small">상대가 수락하면 개인 대화가 열려요. {wallet.data && <>사용 가능 {wallet.data.balance}P</>}</T>
              <Button label={'호감 메시지 보내기' + (wallet.data ? ' · ' + wallet.data.cost.interest + 'P' : '')}
                disabled={!message.trim() || !maySpend(wallet.data?.cost.interest)} busy={action.isPending} onPress={() => action.mutate({
                  rpc: 'friend_points', action: 'interest', body: { scope: 'friend_group', id: room, peer: selected.id, message: message.trim() },
                })} />
              <Button label="작성 취소" variant="ghost" disabled={action.isPending} onPress={() => setMessage(undefined)} />
            </>)}
          {action.isSuccess && <T accessibilityLiveRegion="polite">호감 메시지를 보냈어요. 응답은 소셜링에서 확인해 주세요.</T>}
        </>}
        {selected.receive && <NavRow href={{ pathname: '/activities', params: { peer: selected.id, scope: 'friend_group', scopeId: room } }}
          title="활동 같이하기" icon="calendar" push />}
        <Button label="그룹원 신고" variant="ghost" onPress={() => router.push({ pathname: '/report', params: { userId: selected.id } })} />
        <Button label="그룹원 차단" variant="ghost" busy={groups.isPending}
          onPress={() => groups.mutate({ action: 'block', body: { userId: selected.id } })} />
      </>}
      <ErrorText error={action.error ?? groups.error} />
    </Card>
    {peer && selected?.id === peer && selected.connected && selected.receive &&
      <ActivityForm key={peer} room={room} peer={peer} now={clock} groupSize={groupSize} close={() => setPeer(undefined)} />}
    <FriendActivities groupSize={groupSize} room={room} />
    <GroupPrograms room={room} />
    <Card>
      <Heading title="그룹 관리" />
      <Button label={settings ? '그룹 설정 닫기' : '그룹 설정'} variant="ghost"
        onPress={() => { setSettings(!settings); setLeave(undefined); }} />
      {settings && <>
        {group.prefs && (group.v113 ? <Choice label="그룹원의 개인 요청 받기" active={group.prefs.receive}
          onPress={() => groupWrite.mutate({ action: 'privacy', body: {
            shareBasics: true, sharePhoto: true, receive: !group.prefs?.receive,
          } })} /> : <PrivacyChoices current={group.prefs} change={(prefs) => groupWrite.mutate({ action: 'privacy', body: prefs })} />)}
        {group.v113 && <IntroSafety group={group} room={room} allowLeave={false} />}
        {leave ? <>
          <T>그룹 소개와 채팅은 닫혀요. 이미 수락된 개인 관계와 내 결제·반환 기록은 보존돼요. 예정 약속과 보증금은 기존 약속의 참가·반환 조건에 따라 처리돼요.</T>
          <Button label={leave === 'rematch' ? '그룹을 나가고 매칭 조건 열기' : '친구 그룹 나가기 확인'}
            variant="danger" busy={leaving} onPress={() => onLeave(leave === 'rematch')} />
          <Button label="취소" variant="secondary" disabled={leaving} onPress={() => setLeave(undefined)} />
        </> : <>
          <Button label="그룹 다시 매칭받기" variant="secondary" onPress={() => setLeave('rematch')} />
          <Button label="친구 그룹 나가기" variant="ghost" onPress={() => setLeave('leave')} />
        </>}
        <ErrorText error={leaveError ?? groupWrite.error} />
      </>}
    </Card>
  </>;
}
