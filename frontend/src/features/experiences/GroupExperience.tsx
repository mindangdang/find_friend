import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { Badge, Button, Card, Choice, Empty, ErrorText, Heading, NavRow, Row, Screen, Skeleton, T } from '@/components/ui';
import { activityBudget, useExperienceFlags, useExperienceWrite } from '@/features/activities/api';
import { useGroupExperience } from '@/features/experiences/api';
import { Avatar } from '@/components/photos';
import { lifestyleLabel } from '@/features/social-profile/lifestyle';
import { journeyPlaces } from './journey-places';
import { JourneyHistory, journeyTitle } from './JourneyHistory';
import { dateLabel, won } from '@/lib/format';

export default function GroupExperience() {
  const { groupId } = useLocalSearchParams<{ groupId: string }>();
  const flags = useExperienceFlags();
  const enabled = Boolean(groupId && flags.data?.activities);
  const result = useGroupExperience('overview', { groupId }, enabled);
  const next = useGroupExperience('suggestion', { groupId }, enabled && Boolean(flags.data?.meeting_followups));
  const quests = useGroupExperience('quests', { groupId }, enabled && Boolean(flags.data?.group_quests));
  const write = useExperienceWrite('group_experience_write');
  const [view, setView] = useState<'overview' | 'memory' | 'plan'>('overview');
  const [complete, setComplete] = useState('');
  if (flags.error || result.error) return <Screen back><ErrorText error={flags.error ?? result.error} retry={() => void (flags.error ? flags.refetch() : result.refetch())} /></Screen>;
  if (flags.isPending || (enabled && result.isPending)) return <Screen back><Skeleton count={2} /></Screen>;
  if (!result.data) return <Screen back><Empty title="열 수 없는 그룹이에요" /></Screen>;
  const group = result.data;
  return <Screen back pageWidth={660}>
    <Heading title={group.name} subtitle={group.description || undefined} />
    <Row style={{ flexWrap: 'wrap' }}>
      <Choice label="그룹 소개" active={view === 'overview'} onPress={() => setView('overview')} />
      {flags.data?.group_memories && <Choice label="함께한 기록" active={view === 'memory'} onPress={() => setView('memory')} />}
      {flags.data?.group_planner && <Choice label="모임 준비" active={view === 'plan'} onPress={() => setView('plan')} />}
    </Row>
    {view === 'memory' ? <JourneyHistory meetings={group.memoryMeetings} photosEnabled={Boolean(flags.data?.memory_photos)} /> : view === 'plan' ? <Planner groupId={groupId} /> : <>
      {group.joinedLater && <Card>
        <T type="h3" accessibilityRole="header">새로 합류하셨군요!</T>
        <T>함께한 기록에서 모임이 주로 무엇을 했는지 알아보고, 다음 약속에 참여해 보세요.</T>
        {flags.data?.group_memories && <Button label="지난 모임 기록 보기" variant="secondary" icon="map" onPress={() => setView('memory')} />}
      </Card>}
      <Card>
        <T type="h3" accessibilityRole="header">우리 그룹의 만남</T>
        <T>개설 {dateLabel(group.createdAt)}</T>
        {group.activatedAt ? <T>활동 시작 {dateLabel(group.activatedAt)} · 활동 {group.activeDays ?? 0}일</T> : null}
        <T>검증된 만남 {group.meetings}회 · 공개 장소 {journeyPlaces(group.memoryMeetings).length}곳</T>
        {group.milestones.length > 0 && <Row style={{ flexWrap: 'wrap' }}>{group.milestones.map((label) => <Badge key={label} icon="flag">{label}</Badge>)}</Row>}
        {group.nextMeeting && <NavRow href={{ pathname: group.nextMeeting.kind === 'regular' ? '/meeting/[id]' : '/lightning/[id]', params: { id: group.nextMeeting.id } }}
          title={journeyTitle(group.nextMeeting)} subtitle={`다음 약속 · ${dateLabel(group.nextMeeting.startsAt)}`} icon="calendar" />}
        {flags.data?.availability && <NavRow href={{ pathname: '/availability', params: { groupId } }} title="그룹에 가능 시간 공유" icon="clock" />}
      </Card>
      <Card>
        <T type="h3" accessibilityRole="header">함께하는 친구</T>
        {group.commonInterests.length > 0 && <T>공통 관심사 · {group.commonInterests.join(', ')}</T>}
        {group.members.map((person) => {
          const lifestyle = person.lifestyle.flatMap(({ key, value }) => lifestyleLabel(key, value) ?? []);
          return <Row key={person.id} style={{ alignItems: 'flex-start' }}>
            <Avatar path={person.photo} name={person.name} size={46} />
            <View style={{ flex: 1, gap: 4 }}>
              <T type="h3" accessibilityRole="header">{person.name}</T>
              {person.bio ? <T>{person.bio}</T> : null}
              {person.interests.length > 0 && <T type="small">{person.interests.join(', ')}</T>}
              {lifestyle.length > 0 && <T type="small">{lifestyle.join(' · ')}</T>}
            </View>
          </Row>;
        })}
      </Card>
      {group.memoryMeetings.length > 0 && <Card>
        <T type="h3" accessibilityRole="header">최근 그룹 활동</T>
        {group.memoryMeetings.slice(0, 3).map((item) => <Row key={item.id} style={{ flexWrap: 'wrap' }}>
          <Badge icon={item.kind === 'regular' ? 'check' : 'zap'}>{item.kind === 'regular' ? '정규' : '번개'}</Badge>
          <T>{journeyTitle(item)} · {dateLabel(item.startsAt)}</T>
        </Row>)}
        <Button label="함께한 기록 보기" variant="ghost" onPress={() => setView('memory')} />
      </Card>}
      {group.shared.length > 0 && <Card><T type="h3" accessibilityRole="header">함께 보고 있는 놀거리</T>
        {group.shared.map((item) => item.available ?
          <NavRow key={item.id} href={{ pathname: '/activity/[id]', params: { id: item.id } }} title={item.title} icon="compass" /> :
          <T key={item.id}>{item.title} · 이용 종료</T>)}
      </Card>}
      {next.data && <Card><T type="h3" accessibilityRole="header">다음에 함께할 활동</T>
        <NavRow href={{ pathname: '/activity/[id]', params: { id: next.data.id } }} title={next.data.title} subtitle={next.data.summary} icon="compass" />
      </Card>}
      <ErrorText error={next.error ?? quests.error ?? write.error} />
      {quests.data?.length ? <Card><T type="h3" accessibilityRole="header">이번 달 그룹 퀘스트</T>
        {quests.data.map((quest) => <View key={quest.id} style={{ gap: 7 }}>
          <NavRow href={{ pathname: '/activity/[id]', params: { id: quest.activityId } }} title={quest.title} subtitle={quest.description} icon="flag" />
          {quest.completedAt ? <Badge icon="check">완료</Badge> :
            <Button label={!quest.startedAt ? '이 퀘스트 시작' : complete === quest.id ? '함께 완료했어요' : '완료 표시'}
              variant="secondary" busy={write.isPending} onPress={() => {
                if (quest.startedAt && complete !== quest.id) { setComplete(quest.id); return; }
                write.mutate({ action: quest.startedAt ? 'quest_complete' : 'quest_start',
                  body: { groupId, quest: quest.id, confirmed: Boolean(quest.startedAt) } }, { onSuccess: () => setComplete('') });
              }} />}
        </View>)}
      </Card> : null}
    </>}
  </Screen>;
}

function Planner({ groupId }: { groupId: string }) {
  const [activityId, setActivityId] = useState<string>();
  const result = useGroupExperience('planner', { groupId, activityId });
  const write = useExperienceWrite('group_experience_write');
  if (result.error) return <ErrorText error={result.error} retry={() => void result.refetch()} />;
  if (!result.data) return <Skeleton />;
  const data = result.data;
  const choice = data.activities.find((item) => item.id === activityId);
  return <>
    <Card><T type="h3" accessibilityRole="header">겹치는 시간</T>
      {data.windows.length ? data.windows.map((slot) => <T key={slot.startsAt}>{dateLabel(slot.startsAt)} ~ {dateLabel(slot.endsAt)}
        {slot.budget !== null ? ` · 1인 ${won(slot.budget)} 이하` : ''}</T>) :
        <T>세 명 이상이 공유한 시간이 겹치면 표시돼요.</T>}
      <NavRow href={{ pathname: '/availability', params: { groupId } }} title="내 가능 시간 공유" icon="clock" />
    </Card>
    <Card><T type="h3" accessibilityRole="header">활동과 준비</T>
      {activityId ? <Button label="다른 활동 보기" variant="ghost" onPress={() => setActivityId(undefined)} /> :
        data.activities.map((item) => <Button key={item.id} label={`${item.title} · ${activityBudget(item)}`} variant="secondary"
          onPress={() => setActivityId(item.id)} />)}
      {choice && <>
        <NavRow href={{ pathname: '/activity/[id]', params: { id: choice.id } }} title={choice.title} icon="compass" />
        {choice.supplies.length > 0 && <T>준비물 · {choice.supplies.join(', ')}</T>}
        {choice.roles.map((role) => {
          const assigned = data.roles.find((item) => item.role === role);
          return <Row key={role} style={{ flexWrap: 'wrap', justifyContent: 'space-between' }}>
            <T>{role}{assigned ? ` · ${assigned.name}` : ''}</T>
            {(!assigned || assigned.mine) && <Button label={assigned ? '역할 내려놓기' : '내가 맡기'} variant="ghost" busy={write.isPending}
              onPress={() => write.mutate({ action: assigned ? 'role_release' : 'role_claim', body: { groupId, activityId, role } })} />}
          </Row>;
        })}
        {choice.hasPublicPlace && <Button label="일정 후보로 약속 제안" variant="secondary" icon="calendar" onPress={() => router.push({
          pathname: '/propose', params: { groupId, activity: choice.id, suggestedAt: data.windows[0]?.startsAt },
        })} />}
      </>}
      <ErrorText error={write.error} />
    </Card>
  </>;
}
