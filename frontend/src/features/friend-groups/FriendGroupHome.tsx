import AsyncStorage from '@react-native-async-storage/async-storage';
import { useQuery } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Badge, Button, Card, ErrorText, Heading, NavRow, Row, Screen, Skeleton, T } from '@/components/ui';
import { sessionTime } from '@/features/experience-programs/contract';
import { idSchema } from '@/infrastructure/supabase/contracts';
import { queryClient, useApp, useData } from '@/lib/api';
import { ActivityCommitment } from './ActivityCommitment';
import { useFriendGroup, useFriendGroupWrite, useFriendWallet, useGroupActivities, type FriendGroup } from './api';
import { GroupWorkspace } from './GroupWorkspace';
import { useFriendCommitment } from './commitment-api';
import { conversationStage, openGroupPoll } from './group-engagement';
import { IntroDeck } from './IntroDeck';
import { IntroSafety } from './IntroSafety';
import { MatchPreferences } from './MatchPreferences';
import { PointLink } from './PointWallet';

export default function FriendGroupHome() {
  const uid = useApp((state) => state.uid);
  return <GroupScreen key={uid} home />;
}

export function MyFriendGroup() {
  const uid = useApp((state) => state.uid);
  return <GroupScreen key={uid} home={false} />;
}

function GroupScreen({ home }: { home: boolean }) {
  const { activity } = useLocalSearchParams<{ activity?: string }>();
  const receiptId = !home && idSchema.safeParse(activity).success ? activity : undefined;
  const self = useData('self').data;
  const region = self?.region;
  const status = useFriendGroup();
  const group = status.error ? undefined : status.data;
  const wallet = useFriendWallet(group?.state === 'ACTIVE');
  const [form, setForm] = useState(false);
  const [reviewRoom, setReviewRoom] = useState<string>();
  const write = useFriendGroupWrite();
  const active = group?.state === 'ACTIVE' && group.room;
  const unseen = group?.intro.findIndex((member) => !member.seen) ?? -1;
  const storageKey = 'friend-intro:' + (self?.id ?? '') + ':' + (active || '');
  const introKey = [self?.id, 'friend-intro', active];
  const snoozed = useQuery({
    queryKey: introKey, queryFn: () => AsyncStorage.getItem(storageKey).catch(() => null),
    enabled: Boolean(home && self && active && unseen >= 0 && !group?.introRequired),
    staleTime: Infinity,
  });
  const studyingCards = Boolean(active && (group?.introRequired || reviewRoom === active && group?.intro.length ||
    home && unseen >= 0 && snoozed.isSuccess && !snoozed.data));
  const activityList = useGroupActivities(receiptId && active && !studyingCards ? active : '');
  const showReceipt = status.isSuccess && (!active || (!studyingCards && activityList.isSuccess
    && !activityList.data.some((item) => item.id === receiptId)));
  const closeIntro = () => {
    setReviewRoom(undefined);
    if (group?.introRequired && active) {
      router.push({ pathname: '/group/[id]', params: { id: active } });
      return;
    }
    queryClient.setQueryData(introKey, '1');
    void AsyncStorage.setItem(storageKey, '1').catch(() => undefined);
  };
  const invite = group?.state === 'PROPOSED' || group?.state === 'ACCEPTED';
  return <Screen pageWidth={720} location={region}>
    <Heading title={home ? '내 동네 친구 그룹' : '내 그룹'} />
    {status.isPending && <Skeleton count={2} />}
    <ErrorText error={status.error} retry={() => void status.refetch()} />
    {receiptId && showReceipt ? <ActivityCommitment key={receiptId} id={receiptId} receiptOnly /> : null}
    {group && !active && <>
      {group.state === 'IDLE' && !form && <Card>
        <Heading title="함께할 동네 친구를 만나요" subtitle="가까운 생활권과 가능한 시간이 맞는 네 명이 친구 그룹이 돼요." />
        <Button label={group.prefs ? '다시 매칭 시작' : '친구 그룹 매칭 시작'} icon="users" onPress={() => setForm(true)} />
      </Card>}
      {group.state === 'WAITING' && <Card>
        <Badge icon="clock">매칭 대기 중</Badge>
        <Heading title="조건이 맞는 친구를 찾고 있어요" subtitle="그룹이 준비되면 알림에서 수락할 수 있어요. 기다리는 동안 활동을 둘러보세요." />
        {group.needsConsent && <T>조건 수정에서 멤버 소개 공개에 동의하면 4인 매칭을 계속할 수 있어요.</T>}
        <Row style={{ flexWrap: 'wrap' }}>
          <Button label="매칭 상태 확인" compact busy={write.isPending} onPress={() => write.mutate({ action: 'refresh' })} />
          <Button label="조건 수정" compact variant="secondary" onPress={() => setForm(!form)} />
          <Button label="대기 취소" compact variant="ghost" disabled={write.isPending} onPress={() => {
            setForm(false); write.mutate({ action: 'cancel' });
          }} />
        </Row>
      </Card>}
      {form && !invite && <MatchPreferences self={self} profileReady={group.profileReady} prefs={group.prefs ?? undefined} pending={write.isPending}
        close={() => setForm(false)} submit={(prefs) => write.mutate({ action: 'join', body: { ...prefs, consent: true, disclosureConsent: true } },
          { onSuccess: () => setForm(false) })} />}
      {invite && group.offer ? <Card>
        <Badge tone="success" icon="users">새 그룹 제안</Badge>
        <Heading title={group.state === 'ACCEPTED' ? '다른 그룹원의 응답을 기다려요' : '이 친구 그룹에 참여할까요?'}
          subtitle={group.expiresAt ? sessionTime(group.expiresAt) + '까지 응답 · ' + group.accepted + '/' + group.offered + '명 수락' : undefined} />
        <T>{group.v113 ? '네 명이 모두 수락하면 그룹이 열리고 소개를 확인할 수 있어요.'
          : '전원이 수락하거나 응답 마감까지 4명 이상이 수락하면 그룹이 열려요.'}</T>
        {group.replacements > 0 && <T>그룹 후보가 바뀌었어요. 기존 수락은 유지되며 여기서 철회할 수 있어요.</T>}
        {group.state === 'PROPOSED' && <Button label="그룹 참여 수락" busy={write.isPending}
          onPress={() => write.mutate({ action: 'accept', body: { id: group.offer } })} />}
        <Button label={group.state === 'ACCEPTED' ? '수락 철회' : '이번 제안 거절'} variant="ghost" disabled={write.isPending}
          onPress={() => write.mutate({ action: 'decline', body: { id: group.offer } })} />
      </Card> : null}
      <ErrorText error={write.error} />
    </>}
    {active && group ? <>
      {studyingCards ? <IntroDeck key={active} group={group} room={active} initial={Math.max(0, unseen)} close={closeIntro} />
        : <GroupOverview group={group} room={active} home={home} balance={wallet.data?.balance}
          introLabel={unseen >= 0 ? '멤버 소개 이어보기' : '멤버 소개 다시보기'}
          continueIntro={unseen >= 0 || (!home && group.intro.length > 0) ? () => setReviewRoom(active) : undefined} />}
      {!home && !studyingCards && <GroupWorkspace key={active} group={group} room={active} />}
      {group.introRequired && <IntroSafety group={group} room={active} />}
    </> : null}
    <NavRow href="/activities" title="공개 활동 둘러보기" icon="compass" />
  </Screen>;
}

function GroupOverview({ group, room, home, balance, introLabel, continueIntro }: {
  group: FriendGroup; room: string; home: boolean; balance?: number; introLabel: string; continueIntro?: () => void;
}) {
  const schedule = useGroupActivities(room);
  const clock = useData('self').data?.now;
  const [loadedAt] = useState(Date.now);
  const now = clock ? Date.parse(clock) : loadedAt;
  const confirmed = schedule.data?.filter((activity) => activity.state === 'CONFIRMED' && activity.confirmed && activity.chosen)
    .map((activity) => ({ id: activity.id, title: activity.title, at: activity.options[(activity.chosen ?? 1) - 1],
      minutes: activity.minutes, commitmentStarted: activity.commitmentStarted }))
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const upcoming = confirmed?.find((activity) => Date.parse(activity.at) > now);
  const nextWithCommitment = confirmed?.find((activity) => activity.commitmentStarted
    && Date.parse(activity.at) + activity.minutes * 60_000 >= now);
  const commitment = useFriendCommitment(nextWithCommitment?.id ?? '', home && Boolean(nextWithCommitment));
  const checkIn = commitment.data?.canCheckIn ? nextWithCommitment : undefined;
  const pending = home && schedule.data?.find((activity) => activity.commitmentStarted && activity.state !== 'CANCELLED'
    && !activity.confirmed && activity.chosen !== null && activity.choices.includes(activity.chosen)
    && Date.parse(activity.options[activity.chosen - 1]) > now);
  const funding = useFriendCommitment(pending ? pending.id : '', Boolean(pending));
  const deposit = funding.data?.canDeposit && pending ? pending : undefined;
  const stage = conversationStage(group.lastMessageAt, group.inactive, now);
  const poll = home ? openGroupPoll(schedule.data, now) : undefined;
  const chatRoute = { pathname: '/group/[id]' as const, params: { id: room } };
  const title = checkIn ? '지금 체크인할 수 있어요' : deposit ? '내 참가를 확정해 주세요' : poll ? '함께할 시간을 정해요' : stage === 'first' ? '첫 대화를 시작해요'
    : upcoming && home ? '다음 모임이 있어요' : stage === 'inactive' ? '오랜만에 다시 같이해요'
      : stage === 'quiet' ? '이번 주에 뭐 할까요?' : '내 친구 그룹';
  return <Card>
    <Badge tone="success" icon="users">{group.members.length + 1}명 · 내 친구 그룹</Badge>
    <Heading title={title} />
    {checkIn && <NavRow href={{ pathname: '/my-group', params: { activity: checkIn.id } }}
      title="GPS 체크인 열기" subtitle={checkIn.title} icon="map-pin" />}
    {!checkIn && deposit && <NavRow href={{ pathname: '/my-group', params: { activity: deposit.id } }}
      title="참가 확정 열기" subtitle={deposit.title} icon="calendar" />}
    {!checkIn && !deposit && poll && <NavRow href={chatRoute}
      title={poll.title} subtitle={poll.mine ? '투표 확인과 일정 확정' : '가능한 시간 투표하기'} icon="calendar" />}
    {home && upcoming && !checkIn && !deposit && !poll && stage !== 'first' && <NavRow href={{ pathname: '/my-group', params: { activity: upcoming.id } }}
      title={upcoming.title} subtitle={sessionTime(upcoming.at) + ' · 내 참여 확정'} icon="calendar" />}
    {(!poll || checkIn || deposit) && <NavRow href={chatRoute} title="그룹 채팅 열기" icon="message-circle" push />}
    {home && <NavRow href="/my-group" title={stage === 'inactive' ? '가볍게 할 그룹 활동 고르기' : '그룹 활동과 멤버 보기'} icon="calendar" />}
    {continueIntro && <Button label={introLabel} variant="secondary" onPress={continueIntro} />}
    <PointLink balance={balance} />
  </Card>;
}
