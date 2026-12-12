import AsyncStorage from '@react-native-async-storage/async-storage';
import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable } from 'react-native';
import { Avatar } from '@/components/photos';
import { Badge, Button, Card, ErrorText, Heading, NavRow, Row, Screen, Skeleton, T } from '@/components/ui';
import { money, sessionTime } from '@/features/experience-programs/contract';
import { hasOpenSocialing, useSocialingStatus } from '@/features/socialing/api';
import { formats, seoulTime } from '@/features/socialing/contract';
import { queryClient, useApp, useCommand, useData } from '@/lib/api';
import { mockMode } from '@/lib/config';
import { purposes, schedules, useFriendGroup, useFriendGroupWrite, useGroupActivities, type FriendGroup } from './api';
import { GroupEngagementNotice } from './GroupEngagementNotice';
import { GroupWorkspace } from './GroupWorkspace';
import { useFriendCommitment } from './commitment-api';
import { conversationStage, openGroupPoll } from './group-engagement';
import { IntroDeck } from './IntroDeck';
import { IntroSafety } from './IntroSafety';
import { MatchPreferences } from './MatchPreferences';

export default function FriendGroupHome({ manage = false, member, section }: { manage?: boolean; member?: string; section?: string }) {
  const uid = useApp((state) => state.uid);
  return <GroupScreen key={uid} manage={manage} member={member} section={section} />;
}

function GroupScreen({ manage, member, section }: { manage: boolean; member?: string; section?: string }) {
  const self = useData('self').data;
  const region = self?.region;
  const status = useFriendGroup();
  const socialing = useSocialingStatus(Boolean(self?.active) && status.data?.state === 'IDLE');
  const group = status.error ? undefined : status.data;
  const [form, setForm] = useState(false);
  const [reviewRoom, setReviewRoom] = useState<string>();
  const write = useFriendGroupWrite();
  const leaveGroup = useCommand();
  const active = group?.state === 'ACTIVE' && group.room;
  const unseen = group?.intro.findIndex((member) => !member.seen) ?? -1;
  const storageKey = 'friend-intro:' + (self?.id ?? '') + ':' + (active || '');
  const introKey = [self?.id, 'friend-intro', active];
  const snoozed = useQuery({
    queryKey: introKey, queryFn: () => AsyncStorage.getItem(storageKey).catch(() => null),
    enabled: Boolean(self && active && unseen >= 0 && !group?.introRequired),
    staleTime: Infinity,
  });
  const studyingCards = Boolean(active && (group?.introRequired || reviewRoom === active && group?.intro.length ||
    unseen >= 0 && snoozed.isSuccess && !snoozed.data));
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
  const closed = group?.engagement && ['EXPIRED', 'CLOSED'].includes(group.engagement.state) ? group.engagement : undefined;
  return <Screen pageWidth={720} location={region} back={manage}>
    {manage && <Heading title={section === 'activity' ? '그룹 활동' : '그룹 관리'} />}
    {!manage && !active && !status.isPending && <Heading title="내 동네 친구 그룹" />}
    {status.isPending && <Skeleton count={2} />}
    <ErrorText error={status.error} retry={() => void status.refetch()} />
    {group && !active && <>
      {group.state === 'IDLE' && !form && <Card>
        <Heading title={closed ? '다음 친구 그룹을 찾아보세요' : '같이할 활동부터 골라보세요'}
          subtitle={closed ? undefined : '날짜와 활동이 맞는 친구를 찾아요.'} />
        {closed && <GroupEngagementNotice engagement={closed} />}
        {hasOpenSocialing(socialing.data?.state) ? <NavRow href="/socialing" title="내 소셜링 상태 확인" icon="clock" push />
          : <>
            <Button label="친구와 2:2 소셜링" icon="users"
              onPress={() => router.push({ pathname: '/socialing', params: { mode: 'friend' } })} />
            <NavRow href={{ pathname: '/socialing', params: { mode: 'solo' } }} title="혼자 참여하기" icon="compass" push />
            <NavRow href={{ pathname: '/socialing', params: { mode: 'known' } }} title="아는 사람과 새 활동하기" icon="calendar" push />
            {mockMode && <Button label={group.prefs || closed ? '다시 매칭받기' : '친구 그룹 매칭 시작'} variant="ghost"
              icon="users" onPress={() => setForm(true)} />}
          </>}
      </Card>}
      {group.state === 'WAITING' && <Card>
        <Badge icon="clock">매칭 대기 중</Badge>
        <Heading title="조건이 맞는 친구를 찾고 있어요" subtitle="그룹이 준비되면 알림에서 수락할 수 있어요." />
        {group.prefs && <T type="small">{[region, purposes[group.prefs.purpose], '직선 ' + group.prefs.km + 'km',
          group.prefs.minAge + '~' + group.prefs.maxAge + '세', ...group.prefs.schedule.map((slot) => schedules[slot]),
          '활동당 ' + money(group.prefs.budget)].filter(Boolean).join(' · ')}</T>}
        {group.needsConsent && <T>조건 수정에서 멤버 소개 공개에 동의하면 4인 매칭을 계속할 수 있어요.</T>}
        <Row style={{ flexWrap: 'wrap' }}>
          <Button label="조건 수정" compact onPress={() => setForm(!form)} />
          <Button label="매칭 상태 확인" compact variant="secondary" busy={write.isPending} onPress={() => write.mutate({ action: 'refresh' })} />
          <Button label="대기 취소" compact variant="ghost" disabled={write.isPending} onPress={() => {
            setForm(false); write.mutate({ action: 'cancel' });
          }} />
        </Row>
      </Card>}
      {form && !invite && <T type="small">그룹이 열리면 48시간 동안 알아가고 첫 활동을 정할 수 있어요. 시간이 더 필요하면 그룹원과 연장할 수 있어요.</T>}
      {form && !invite && <MatchPreferences self={self} profileReady={group.profileReady} prefs={group.prefs ?? undefined} pending={write.isPending}
        close={() => setForm(false)} submit={(prefs) => write.mutate({ action: 'join', body: { ...prefs, consent: true, disclosureConsent: true } },
          { onSuccess: () => setForm(false) })} />}
      {invite && group.offer ? <Card>
        <Badge tone="success" icon="users">새 그룹 제안</Badge>
        <Heading title={group.state === 'ACCEPTED' ? '다른 그룹원의 응답을 기다려요' : '이 친구 그룹에 참여할까요?'}
          subtitle={group.expiresAt ? sessionTime(group.expiresAt) + '까지 응답 · ' + group.accepted + '/' + group.offered + '명 수락' : undefined} />
        {group.socialing && <SocialingContext details={group.socialing} />}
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
      {group.socialing && studyingCards && <SocialingContext details={group.socialing} />}
      {studyingCards ? <>
        {group.engagement && <GroupEngagementNotice engagement={group.engagement} />}
        <IntroDeck key={active} group={group} room={active} initial={Math.max(0, unseen)} close={closeIntro} />
        {!manage && <SocialShortcuts />}
      </>
        : <>
          {group.socialing && <>
            <SocialingContext details={group.socialing} />
            <NavRow href={{ pathname: '/socialing-group/[id]', params: { id: active } }}
              title="그룹 일상 공유와 장소 혜택" icon="users" push />
          </>}
          {manage ? <GroupWorkspace key={active + ':' + (member ?? '')} group={group} room={active} initialMember={member} section={section}
            leaving={leaveGroup.isPending} leaveError={leaveGroup.error}
            onLeave={(rematch) => leaveGroup.mutate({ action: 'leave_group', body: { groupId: active } },
              { onSuccess: () => { if (rematch) setForm(true); } })} />
            : <GroupOverview group={group} room={active} self={self} />}
          {manage && !section && !member && group.intro.length > 0 && <Button label={unseen >= 0 ? '멤버 소개 이어보기' : '멤버 소개 다시보기'}
            variant="ghost" onPress={() => setReviewRoom(active)} />}
        </>}
      {group.introRequired && <IntroSafety group={group} room={active} />}
    </> : null}
    {!manage && !active && <SocialShortcuts />}
    {!active && <NavRow href="/activities" title="공개 활동 둘러보기" icon="compass" />}
  </Screen>;
}

function SocialingContext({ details }: { details: NonNullable<FriendGroup['socialing']> }) {
  return <Card>
    <T type="h3">{details.activity} · {formats[details.composition]}</T>
    <T>서울 {details.district} · 최소 {details.minutes}분 · 1인 최대 {money(details.budget)}</T>
    {details.windows.map(({ start, end }) => <T key={start} type="small">{seoulTime(start)}–{seoulTime(end, false)}</T>)}
    <T type="small">함께 가능한 시간이에요. 장소와 비용을 확인하고 각자 동의하면 확정돼요.</T>
  </Card>;
}

function SocialShortcuts() {
  return <Row style={{ flexWrap: 'wrap' }}>
    <NavRow href={{ pathname: '/social-action', params: { intent: 'interest', source: 'home' } }} title="호감 메시지" icon="message-circle" push />
    <NavRow href={{ pathname: '/social-action', params: { intent: 'joint', source: 'home' } }} title="공동 참여 요청" icon="users" push />
  </Row>;
}

function GroupOverview({ group, room, self }: {
  group: FriendGroup; room: string; self?: { nickname?: string | null; photo?: string | null };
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
  const commitment = useFriendCommitment(nextWithCommitment?.id ?? '', Boolean(nextWithCommitment));
  const checkIn = commitment.data?.canCheckIn ? nextWithCommitment : undefined;
  const pending = schedule.data?.find((activity) => activity.commitmentStarted && activity.state !== 'CANCELLED'
    && !activity.confirmed && activity.chosen !== null && activity.choices.includes(activity.chosen)
    && Date.parse(activity.options[activity.chosen - 1]) > now);
  const funding = useFriendCommitment(pending ? pending.id : '', Boolean(pending));
  const deposit = funding.data?.canDeposit && pending ? pending : undefined;
  const stage = conversationStage(group.lastMessageAt, group.inactive, now);
  const poll = openGroupPoll(schedule.data, now);
  const chat = { pathname: '/group/[id]' as const, params: { id: room } };
  const activityHref = (id: string) => ({ pathname: '/group-activity/[id]' as const, params: { id } });
  const engagement = group.engagement;
  const agreement = engagement?.state === 'ACTIVITY_AGREED' ? engagement.agreedActivity : undefined;
  const first = confirmed?.find((activity) => activity.id === engagement?.establishedActivity);
  const followup = first && Date.parse(first.at) + first.minutes * 60_000 <= now;
  const plan = { pathname: '/my-group' as const, params: { section: 'activity' } };
  const extension = { pathname: '/my-group' as const, params: { section: 'engagement' } };
  const next = checkIn ? { title: '지금 체크인할 수 있어요', label: 'GPS 체크인 열기', subtitle: checkIn.title, href: activityHref(checkIn.id) }
    : deposit ? { title: '내 참가를 확정해 주세요', label: '참가 확정 열기', subtitle: deposit.title, href: activityHref(deposit.id) }
      : upcoming ? { title: '다음 모임이 있어요', label: upcoming.title, subtitle: sessionTime(upcoming.at), href: activityHref(upcoming.id) }
        : agreement ? { title: '첫 활동의 조건을 확인해요', label: '참가 조건 확인', href: activityHref(agreement) }
          : first ? { title: followup ? '다음 경험을 이어가요' : '첫 활동을 진행하고 있어요',
            label: followup ? '첫 활동과 다음 행동 보기' : '첫 활동 보기', href: activityHref(first.id) }
            : engagement?.deadlineNotice ? { title: '소셜링 시간이 얼마 남지 않았어요', label: '그룹 지속 여부 확인', href: extension }
              : stage === 'first' ? { title: '서로 알아가는 첫 대화', label: '첫 대화 시작하기', href: chat }
                : poll ? { title: '함께할 시간을 정해요', label: '가능한 활동 선택하기', subtitle: poll.title, href: plan }
                  : { title: '첫 활동을 정해 볼까요?', label: '활동 후보 확인', href: plan };
  return <>
    <Card>
      <Heading title={group.identity?.title ?? '현재 친구 그룹'} subtitle={group.identity?.description} />
      <Row style={{ flexWrap: 'wrap', gap: 10 }}>
        {self?.nickname ? <Row><Avatar path={self.photo} name={self.nickname} size={30} /><T type="small">나</T></Row> : null}
        {group.members.map((member) => <Pressable key={member.id} accessibilityRole="button" accessibilityLabel={member.name + ' 프로필'}
          onPress={() => router.push({ pathname: '/my-group', params: { member: member.id } })}>
          <Row>
            <Avatar path={group.intro.find((intro) => intro.id === member.id)?.photo} name={member.name} size={32} />
            <T type="small">{member.name}</T>
          </Row>
        </Pressable>)}
      </Row>
      {engagement && <GroupEngagementNotice engagement={engagement} />}
      <Button label="그룹 대화하기" icon="message-circle" onPress={() => router.push(chat)} />
      <SocialShortcuts />
    </Card>
    <Card>
      <Heading title={next.title} subtitle={next.subtitle} />
      <Button label={next.label} icon={next.href.pathname === chat.pathname ? 'message-circle' : 'calendar'} onPress={() => router.push(next.href)} />
    </Card>
    <NavRow href="/my-group" title="그룹 관리 및 재매칭" icon="settings" push />
  </>;
}
