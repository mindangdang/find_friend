import { router } from 'expo-router';
import { useState } from 'react';
import { Button, Card, Choice, ErrorText, Heading, NavRow, Row, T } from '@/components/ui';
import { useCommand, useData } from '@/lib/api';
import { ActivityForm } from './ActivityForm';
import { useFriendAction, useFriendGroupWrite, useFriendWallet, type FriendGroup } from './api';
import { FriendActivities, GroupPrograms } from './FriendGroupActivities';
import { IntroSafety } from './IntroSafety';
import { PrivacyChoices } from './MatchPreferences';

export function GroupWorkspace({ group, room }: { group: FriendGroup; room: string }) {
  const [peer, setPeer] = useState<string>();
  const [member, setMember] = useState<string>();
  const [settings, setSettings] = useState(false);
  const [leave, setLeave] = useState(false);
  const groupWrite = useFriendGroupWrite();
  const action = useFriendAction();
  const groups = useCommand();
  const wallet = useFriendWallet();
  const clock = useData('self').data?.now;
  const groupSize = group.members.length + 1;
  const selected = group.members.find((person) => person.id === member);
  const maySpend = (cost: number | undefined) => cost != null && (wallet.data?.balance ?? 0) >= cost;
  return <>
    <FriendActivities groupSize={groupSize} room={room} />
    <GroupPrograms room={room} />
    <Card>
      <Heading title="그룹원과 이어가기" />
      <Row style={{ flexWrap: 'wrap' }}>
        {group.members.map((person) => <Choice label={person.name} key={person.id} active={member === person.id}
          onPress={() => { setMember(member === person.id ? undefined : person.id); setPeer(undefined); action.reset(); }} />)}
      </Row>
      {selected && <>
        {selected.connected ? <>
          <NavRow href="/conversations" title="수락된 개인 대화 보기" icon="message-circle" />
          {selected.receive && <>
            {peer !== selected.id && <Button label="2인 활동 작성하기" variant="secondary" onPress={() => setPeer(selected.id)} />}
            <T type="small">서로 관심을 확인했어요. 2인 활동을 무료로 제안할 수 있어요.</T>
          </>}
        </> : selected.receive && <>
          <T type="small">관심 요청을 상대가 수락하면 개인 대화를 열 수 있어요. {wallet.data && <>사용 가능 {wallet.data.balance}P</>}</T>
          <Button label={'관심 보내기' + (wallet.data ? ' · ' + wallet.data.cost.interest + 'P' : '')}
            disabled={!maySpend(wallet.data?.cost.interest) || action.isSuccess} busy={action.isPending} onPress={() => action.mutate({
              rpc: 'friend_points', action: 'interest', body: { scope: 'friend_group', id: room, peer: selected.id },
            })} />
          {action.isSuccess && <T accessibilityLiveRegion="polite">요청을 보냈어요. 응답은 대화에서 확인해 주세요.</T>}
        </>}
        {selected.receive && <NavRow href={{ pathname: '/joint-experience', params: { peer: selected.id, scope: 'friend_group', scopeId: room } }}
          title="프로그램 공동 참여 제안" icon="calendar" />}
        <Button label="그룹원 신고" variant="ghost" onPress={() => router.push({ pathname: '/report', params: { userId: selected.id } })} />
        <Button label="그룹원 차단" variant="ghost" busy={groups.isPending}
          onPress={() => groups.mutate({ action: 'block', body: { userId: selected.id } })} />
      </>}
      <ErrorText error={action.error ?? groups.error} />
    </Card>
    {peer && selected?.id === peer && selected.connected && selected.receive &&
      <ActivityForm key={peer} room={room} peer={peer} now={clock} groupSize={groupSize} close={() => setPeer(undefined)} />}
    {group.v113 && group.prefs && <Card>
      <Choice label="그룹원의 개인 요청 받기" active={group.prefs.receive}
        onPress={() => groupWrite.mutate({ action: 'privacy', body: {
          shareBasics: true, sharePhoto: true, receive: !group.prefs?.receive,
        } })} />
      <ErrorText error={groupWrite.error} />
    </Card>}
    {group.v113 && <IntroSafety group={group} room={room} />}
    {!group.v113 && group.prefs && <Card>
      <Button label="공개 설정과 그룹 나가기" variant="ghost" onPress={() => { setSettings(!settings); setLeave(false); }} />
      {settings && <>
        <PrivacyChoices current={group.prefs} change={(prefs) => groupWrite.mutate({ action: 'privacy', body: prefs })} />
        <Button label={leave ? '친구 그룹에서 나가기 확인' : '친구 그룹 나가기'} variant={leave ? 'danger' : 'ghost'} busy={groups.isPending}
          onPress={() => leave ? groups.mutate({ action: 'leave_group', body: { groupId: room } }) : setLeave(true)} />
        {leave && <T type="small">나가면 이 그룹의 소개와 대화가 닫혀요. 새 매칭은 홈에서 시작할 수 있어요.</T>}
        <ErrorText error={groupWrite.error ?? groups.error} />
      </>}
    </Card>}
  </>;
}
