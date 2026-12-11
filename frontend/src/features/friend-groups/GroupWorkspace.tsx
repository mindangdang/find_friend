import { router } from 'expo-router';
import { useState } from 'react';
import { Avatar } from '@/components/photos';
import { Button, Card, Choice, ErrorText, Heading, NavRow, Row, T } from '@/components/ui';
import { InterestMessageComposer } from '@/features/activity-connections/InterestMessageComposer';
import { conversationHref, useMatchedFriends } from '@/features/activity-connections/api';
import { useCommand, useData } from '@/lib/api';
import { ActivityForm } from './ActivityForm';
import { occupations, useFriendGroupWrite, type FriendGroup } from './api';
import { FriendActivities, GroupPrograms } from './FriendGroupActivities';
import { GroupEngagementNotice } from './GroupEngagementNotice';
import { IntroSafety } from './IntroSafety';
import { PrivacyChoices } from './MatchPreferences';

export function GroupWorkspace({ group, room, initialMember, section, leaving, leaveError, onLeave }: {
  group: FriendGroup; room: string; initialMember?: string; section?: string; leaving: boolean; leaveError: unknown; onLeave: (rematch: boolean) => void;
}) {
  const [peer, setPeer] = useState<string>();
  const [member, setMember] = useState(initialMember);
  const [settings, setSettings] = useState(false);
  const [leave, setLeave] = useState<'leave' | 'rematch'>();
  const [compose, setCompose] = useState(false);
  const groupWrite = useFriendGroupWrite();
  const groups = useCommand();
  const clock = useData('self').data?.now;
  const groupSize = group.members.length + 1;
  const selected = group.members.find((person) => person.id === member);
  const selectedIntro = group.intro.find((person) => person.id === member);
  const matched = useMatchedFriends(selected?.connected === true);
  const friend = matched.data?.find((item) => item.id === member);
  const engagementOnly = section === 'engagement';
  const planOnly = section === 'activity';
  const groupOverview = !engagementOnly && !planOnly && !initialMember;
  if (engagementOnly) return <Card>
    <Heading title="그룹 소셜링" />
    {group.engagement && <GroupEngagementNotice engagement={group.engagement} controls />}
    <NavRow href={{ pathname: '/my-group', params: { section: 'activity' } }} title="첫 활동 확인" icon="calendar" push />
  </Card>;
  return <>
    {!planOnly && <Card>
      <Heading title={initialMember && selected ? selected.name + ' 프로필' : '그룹원과 이어가기'} />
      {!initialMember && <Row style={{ flexWrap: 'wrap' }}>
        {group.members.map((person) => <Row key={person.id}>
          <Avatar path={group.intro.find((intro) => intro.id === person.id)?.photo} name={person.name} size={28} />
          <Choice label={person.name} active={member === person.id}
            onPress={() => { setMember(member === person.id ? undefined : person.id); setPeer(undefined); setCompose(false); }} />
        </Row>)}
      </Row>}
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
        </> : selected.receive && !compose && <Button label="호감 메시지 쓰기" variant="secondary" onPress={() => setCompose(true)} />}
        {selected.receive && <NavRow href={{ pathname: '/activities', params: { peer: selected.id, scope: 'friend_group', scopeId: room, source: 'group_member' } }}
          title="활동 같이하기" icon="calendar" push />}
        <Button label="그룹원 신고" variant="ghost" onPress={() => router.push({ pathname: '/report', params: { userId: selected.id } })} />
        <Button label="그룹원 차단" variant="ghost" busy={groups.isPending}
          onPress={() => groups.mutate({ action: 'block', body: { userId: selected.id } })} />
      </>}
      {initialMember && !selected ? <T>이 그룹원의 소개를 열 수 없어요.</T> : null}
      <ErrorText error={groups.error} />
    </Card>}
    {selected?.receive && !selected.connected && compose && <InterestMessageComposer key={selected.id} peer={selected.id}
      nickname={selected.name} photo={selectedIntro?.photo} scope="friend_group" context={room} source="group_member" onCancel={() => setCompose(false)} />}
    {peer && selected?.id === peer && selected.connected && selected.receive &&
      <ActivityForm key={peer} room={room} peer={peer} now={clock} groupSize={groupSize} close={() => setPeer(undefined)} />}
    {!initialMember && <>
      {groupOverview && group.engagement && <Card><Heading title="그룹 소셜링" />
        <GroupEngagementNotice engagement={group.engagement} controls />
      </Card>}
      <FriendActivities groupSize={groupSize} room={room} />
      <GroupPrograms room={room} />
    </>}
    {groupOverview && <Card>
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
    </Card>}
  </>;
}
