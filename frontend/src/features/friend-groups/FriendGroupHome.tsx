import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { Avatar } from '@/components/photos';
import { Badge, Button, Card, Choice, ErrorText, Heading, NavRow, Row, Screen, Skeleton, T, useColors } from '@/components/ui';
import { sessionTime } from '@/features/experience-programs/contract';
import { useCommand, useData } from '@/lib/api';
import { occupations, useFriendAction, useFriendGroup, useFriendGroupWrite, useFriendWallet, useGroupActivities, type FriendGroup } from './api';
import { FriendActivities, GroupPrograms } from './FriendGroupActivities';
import { MatchPreferences, PrivacyChoices } from './MatchPreferences';
import { PointLink } from './PointWallet';

export default function FriendGroupHome() {
  return <GroupScreen home />;
}

export function MyFriendGroup() {
  return <GroupScreen home={false} />;
}

function GroupScreen({ home }: { home: boolean }) {
  const region = useData('self').data?.region;
  const status = useFriendGroup();
  const group = status.error ? undefined : status.data;
  const wallet = useFriendWallet(group?.state === 'ACTIVE');
  const [form, setForm] = useState(false);
  const [showIntro, setShowIntro] = useState(!home ? false : true);
  const write = useFriendGroupWrite();
  const active = group?.state === 'ACTIVE' && group.room;
  const unseen = group?.intro.findIndex((member) => !member.seen) ?? -1;
  const studyingCards = showIntro && (unseen >= 0 || (!home && Boolean(group?.intro.length)));
  const invite = group?.state === 'PROPOSED' || group?.state === 'ACCEPTED';
  return <Screen pageWidth={720} location={region}>
    <Heading title={home ? '내 동네 친구 그룹' : '내 그룹'} />
    {status.isPending && <Skeleton count={2} />}
    <ErrorText error={status.error} retry={() => void status.refetch()} />
    {group && !active && <>
      {group.state === 'IDLE' && !form && <Card>
        <Heading title="함께할 동네 친구를 만나요" subtitle="가까운 생활권과 가능한 시간이 맞는 4~6명이 수락하면 그룹이 열려요." />
        <Button label={group.prefs ? '다시 매칭 시작' : '친구 그룹 매칭 시작'} icon="users" onPress={() => setForm(true)} />
      </Card>}
      {group.state === 'WAITING' && <Card>
        <Badge icon="clock">매칭 대기 중</Badge>
        <Heading title="조건이 맞는 친구를 찾고 있어요" subtitle="그룹이 준비되면 알림에서 수락할 수 있어요. 기다리는 동안 활동을 둘러보세요." />
        <Row style={{ flexWrap: 'wrap' }}>
          <Button label="매칭 상태 확인" compact busy={write.isPending} onPress={() => write.mutate({ action: 'refresh' })} />
          <Button label="조건 수정" compact variant="secondary" onPress={() => setForm(!form)} />
          <Button label="대기 취소" compact variant="ghost" disabled={write.isPending} onPress={() => {
            setForm(false); write.mutate({ action: 'cancel' });
          }} />
        </Row>
      </Card>}
      {form && !invite && <MatchPreferences prefs={group.prefs ?? undefined} pending={write.isPending}
        close={() => setForm(false)} submit={(prefs) => write.mutate({ action: 'join', body: { ...prefs, consent: true } },
          { onSuccess: () => setForm(false) })} />}
      {invite && group.offer ? <Card>
        <Badge tone="success" icon="users">새 그룹 제안</Badge>
        <Heading title={group.state === 'ACCEPTED' ? '다른 그룹원의 응답을 기다려요' : '이 친구 그룹에 참여할까요?'}
          subtitle={group.expiresAt ? sessionTime(group.expiresAt) + '까지 응답 · ' + group.accepted + '/' + group.offered + '명 수락' : undefined} />
        <T>최소 4명이 수락하면 소개와 그룹 채팅이 열려요. 소개에 공개할 정보는 직접 선택할 수 있어요.</T>
        {group.state === 'PROPOSED' && <Button label="그룹 참여 수락" busy={write.isPending}
          onPress={() => write.mutate({ action: 'accept', body: { id: group.offer } })} />}
        <Button label={group.state === 'ACCEPTED' ? '수락 철회' : '이번 제안 거절'} variant="ghost" disabled={write.isPending}
          onPress={() => write.mutate({ action: 'decline', body: { id: group.offer } })} />
      </Card> : null}
      <ErrorText error={write.error} />
    </>}
    {active && group ? <>
      {studyingCards ? <IntroDeck key={active} group={group} room={active} initial={Math.max(0, unseen)} close={() => setShowIntro(false)} />
        : <GroupOverview group={group} room={active} home={home} balance={wallet.data?.balance}
          introLabel={unseen >= 0 ? '멤버 소개 이어보기' : '멤버 소개 다시보기'}
          continueIntro={unseen >= 0 || (!home && group.intro.length > 0) ? () => setShowIntro(true) : undefined} />}
      {!home && !studyingCards && <GroupWorkspace key={active} group={group} room={active} />}
    </> : null}
    <NavRow href="/activities" title="공개 활동 둘러보기" icon="compass" />
  </Screen>;
}

function IntroDeck({ group, room, initial, close }: { group: FriendGroup; room: string; initial: number; close: () => void }) {
  const colors = useColors();
  const write = useFriendGroupWrite();
  const [peer, setPeer] = useState(group.intro[initial]?.id);
  const position = group.intro.findIndex((member) => member.id === peer);
  const index = position >= 0 ? position : Math.max(0, group.intro.findIndex((member) => !member.seen));
  const current = group.intro[index];
  if (!current) return <Button label="그룹으로 가기" onPress={close} />;
  return <Card>
    <Heading title="그룹원 소개" subtitle={`${index + 1} / ${group.intro.length}`} />
    <View style={{ alignItems: 'center', paddingVertical: 14 }}>
      <Avatar path={current.photo} name="멤버" size={168} />
      {!current.photo && <T type="small" color={colors.textSecondary}>사진 비공개</T>}
    </View>
    <Row style={{ flexWrap: 'wrap' }}>
      {current.age != null && <Badge>{current.age}세</Badge>}
      {current.gender ? <Badge>{current.gender}</Badge> : null}
      {current.region ? <Badge>{current.region}</Badge> : null}
      {current.occupation && <Badge>{occupations[current.occupation]}</Badge>}
      {current.age == null && !current.gender && !current.region && !current.occupation && <T type="small">공개된 소개 항목이 없어요.</T>}
    </Row>
    <ErrorText error={write.error} />
    <Button label={index + 1 === group.intro.length ? '소개 확인 마치기' : '다음 멤버 보기'} busy={write.isPending}
      onPress={() => write.mutate({ action: 'review', body: { id: room, peer: current.id } }, { onSuccess: () => {
        const next = group.intro[index + 1];
        if (next) setPeer(next.id); else close();
      } })} />
    <Row style={{ flexWrap: 'wrap' }}>
      {index > 0 && <Button label="이전 카드" compact variant="ghost" disabled={write.isPending}
        onPress={() => setPeer(group.intro[index - 1].id)} />}
      <Button label="나중에 이어보기" compact variant="ghost" disabled={write.isPending} onPress={close} />
    </Row>
  </Card>;
}

function GroupOverview({ group, room, home, balance, introLabel, continueIntro }: {
  group: FriendGroup; room: string; home: boolean; balance?: number; introLabel: string; continueIntro?: () => void;
}) {
  const schedule = useGroupActivities(room);
  const clock = useData('self').data?.now;
  const [loadedAt] = useState(Date.now);
  const now = clock ? Date.parse(clock) : loadedAt;
  const upcoming = schedule.data?.filter((activity) => activity.state === 'CONFIRMED' && activity.confirmed && activity.chosen)
    .map((activity) => ({ title: activity.title, at: activity.options[(activity.chosen ?? 1) - 1] }))
    .filter((activity) => Date.parse(activity.at) > now).sort((a, b) => Date.parse(a.at) - Date.parse(b.at))[0];
  return <Card>
    <Badge tone="success" icon="users">{group.members.length + 1}명 · 내 친구 그룹</Badge>
    <Heading title={group.inactive ? '오랜만에 다시 같이해요' : group.lastMessageAt ? '친구 그룹에 들러볼까요?' : '첫 대화를 시작해요'}
      subtitle={group.inactive ? '이번 주 가능한 시간을 묻거나 새로운 활동을 제안해 보세요.'
        : group.lastMessageAt ? undefined : '“이번 주말에 가볍게 산책할 사람 있나요?”처럼 한 문장으로 말을 걸어 보세요.'} />
    <NavRow href={{ pathname: '/group/[id]', params: { id: room } }} title="그룹 채팅 열기" icon="message-circle" push />
    {home && <NavRow href="/my-group" title={upcoming?.title ?? "그룹 활동과 멤버 보기"}
      subtitle={upcoming ? sessionTime(upcoming.at) + " · 내 참여 확정" : undefined} icon="calendar" />}
    {continueIntro && <Button label={introLabel} variant="secondary" onPress={continueIntro} />}
    <PointLink balance={balance} />
  </Card>;
}

function GroupWorkspace({ group, room }: { group: FriendGroup; room: string }) {
  const [peer, setPeer] = useState<string>();
  const [member, setMember] = useState<string>();
  const [settings, setSettings] = useState(false);
  const [leave, setLeave] = useState(false);
  const groupWrite = useFriendGroupWrite();
  const action = useFriendAction();
  const groups = useCommand();
  const wallet = useFriendWallet();
  const selected = group.members.find((person) => person.id === member);
  const maySpend = (cost: number | undefined) => cost != null && (wallet.data?.balance ?? 0) >= cost;
  return <>
    <FriendActivities room={room} peer={peer} closePeer={() => setPeer(undefined)} />
    <GroupPrograms room={room} />
    <Card>
      <Heading title="그룹원과 이어가기" />
      <Row style={{ flexWrap: 'wrap' }}>
        {group.members.map((person) => <Choice label={person.name} key={person.id} active={member === person.id}
          onPress={() => { setMember(member === person.id ? undefined : person.id); action.reset(); }} />)}
      </Row>
      {selected && <>
        {selected.connected ? <>
          <NavRow href="/conversations" title="수락된 개인 대화 보기" icon="message-circle" />
          {selected.receive && <>
            <Button label="2인 활동 작성하기" variant="secondary" onPress={() => setPeer(selected.id)} />
            <NavRow href={{ pathname: '/joint-experience', params: { peer: selected.id, scope: 'friend_group', scopeId: room } }}
              title="프로그램 공동 참여 제안" icon="calendar" />
          </>}
        </> : selected.receive && <>
          <T type="small">관심 요청을 상대가 수락하면 개인 대화를 열 수 있어요.</T>
          <Button label={'관심 보내기' + (wallet.data ? ' · ' + wallet.data.cost.interest + 'P' : '')}
            disabled={!maySpend(wallet.data?.cost.interest) || action.isSuccess} busy={action.isPending} onPress={() => action.mutate({
              rpc: 'friend_points', action: 'interest', body: { scope: 'friend_group', id: room, peer: selected.id },
            })} />
          {action.isSuccess && <T accessibilityLiveRegion="polite">요청을 보냈어요. 응답은 대화에서 확인해 주세요.</T>}
        </>}
        <Button label="그룹원 신고" variant="ghost" onPress={() => router.push({ pathname: '/report', params: { userId: selected.id } })} />
        <Button label="그룹원 차단" variant="ghost" busy={groups.isPending}
          onPress={() => groups.mutate({ action: 'block', body: { userId: selected.id } })} />
      </>}
      <ErrorText error={action.error ?? groups.error} />
    </Card>
    {group.prefs && <Card>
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
