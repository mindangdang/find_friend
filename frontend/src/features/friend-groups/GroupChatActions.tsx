import { useState } from 'react';
import { Badge, Button, Card, ErrorText, Heading, NavRow, Row, T } from '@/components/ui';
import { money, sessionTime } from '@/features/experience-programs/contract';
import { ActivityForm } from './ActivityForm';
import { useFriendAction, useFriendChatVisit, useFriendGroup, useGroupActivities, useGroupActivitySignals, type FriendActivity } from './api';
import { firstActivityPoll } from './group-engagement';
import { useGroupConversation } from './conversation-api';
import { GroupConversationPrompt } from './GroupConversationPrompt';

const starters = [
  { label: '주말 일정 묻기', message: '이번 주말에 시간 괜찮은 분 있나요?' },
  { label: '동네 산책 제안', message: '동네에서 가볍게 산책할 분 있나요?' },
  { label: '인사 건네기', message: '안녕하세요! 저는 동네에서 가볍게 같이할 친구를 만나고 싶어요.' },
];

export function GroupChatActions({ room, now, showStarters, draft, answer }: {
  room: string; now: number; showStarters: boolean; draft: (value: string) => void; answer: (id: string) => void;
}) {
  const activities = useGroupActivities(room);
  const conversation = useGroupConversation(room);
  const group = useFriendGroup();
  const [form, setForm] = useState<'custom' | FriendActivity>();
  const [showCandidates, setShowCandidates] = useState(false);
  const signals = useGroupActivitySignals(room, Boolean(form));
  const candidates = firstActivityPoll(activities.data, now);
  const candidatesVisible = showCandidates || Boolean(conversation.data?.activityHint) || conversation.data?.stage === 'legacy';
  useFriendChatVisit(room, group.data?.v113 === true, candidates.length > 0 && candidatesVisible);
  const authored = activities.data?.find((item) => !item.system && !item.private && !item.commitmentStarted
    && item.state === 'VOTING' && item.options.some((slot) => Date.parse(slot) > now));
  const activeCommitment = activities.data?.find((item) => !item.private && item.commitmentStarted && item.state !== 'CANCELLED'
    && item.chosen != null && Date.parse(item.options[item.chosen - 1]) + item.minutes * 60_000 > now);
  const highestVotes = Math.max(0, ...candidates.map((item) => item.votes[0]));
  const basis = candidates[0] ?? authored ?? activities.data?.find((item) => item.system && item.state === 'VOTING'
    && item.options.every((slot) => Date.parse(slot) <= now));
  const groupSize = (group.data?.members.length ?? 3) + 1;

  return <>
    {conversation.data?.prompt && <GroupConversationPrompt key={conversation.data.prompt.id} room={room}
      value={conversation.data.prompt} answer={answer} />}
    {activeCommitment && <NavRow href={{ pathname: '/group-activity/[id]', params: { id: activeCommitment.id } }} push
      title={activeCommitment.title} subtitle="참가 확정과 약속 상세" icon="calendar" />}
    {candidates.length > 0 && !candidatesVisible && <Button label="첫 활동 후보 보기" compact variant="ghost"
      icon="calendar" onPress={() => setShowCandidates(true)} />}
    {candidates.length > 0 && candidatesVisible && <Card>
      <Heading title="첫 만남을 정해볼까요?" subtitle={conversation.data?.activityHint === 'plan'
        ? '가능한 시간을 골라 날짜와 장소를 함께 정해요.' : '가능한 활동을 모두 골라 주세요.'} />
      <Badge>시스템 제안</Badge>
      {candidates.map((activity) => <InlinePoll key={activity.id} activity={activity} room={room} now={now} allowPartial={!group.data?.socialing}
        leading={highestVotes > 0 && activity.votes[0] === highestVotes} />)}
    </Card>}
    {authored && <Card>
      <Heading title={authored.title} subtitle="그룹원이 제안했어요" />
      <InlinePoll activity={authored} room={room} now={now} />
    </Card>}
    {form ? <ActivityForm key={typeof form === 'string' ? form : form.id}
      room={room} groupSize={groupSize} now={new Date(now).toISOString()} schedules={signals.data?.schedule}
      reschedule={typeof form === 'string' ? undefined : form} close={() => setForm(undefined)} />
      : <Row style={{ flexWrap: 'wrap' }}>
        {basis && <Button label="다른 시간 제안하기" compact variant="secondary" onPress={() => setForm(basis)} />}
        <Button label="직접 활동 제안하기" compact variant="ghost" onPress={() => setForm('custom')} />
      </Row>}
    <ErrorText error={activities.error} retry={() => void activities.refetch()} />
    {conversation.data?.stage === 'legacy' && showStarters && candidates.length === 0 && <Card>
      <T type="h3">이렇게 말을 걸어 보세요</T>
      <Row style={{ flexWrap: 'wrap' }}>
        {starters.map((item) => <Button key={item.label} label={item.label} compact variant="secondary"
          onPress={() => draft(item.message)} />)}
      </Row>
    </Card>}
  </>;
}

function InlinePoll({ activity, room, now, leading, allowPartial = true }: { activity: FriendActivity; room: string; now: number; leading?: boolean; allowPartial?: boolean }) {
  const vote = useFriendAction();
  const options = activity.options.map((date, index) => ({
    date, index: index + 1, votes: activity.votes[index], selected: activity.choices.includes(index + 1),
  })).filter(({ date }) => Date.parse(date) > now);
  const best = Math.max(0, ...options.map((option) => option.votes));
  const ready = options.some((option) => option.selected && option.votes >= activity.minimum);
  const partial = allowPartial && activity.system && options.some((option) => option.selected && option.votes === 2);
  return <>
    {activity.system && <T type="h3">{activity.title}</T>}
    <T type="small">{[activity.venue, activity.minutes + '분', activity.budget ? '1인 예상 ' + money(activity.budget) :
      activity.costNote ? '' : '무료', activity.costNote, '기본 ' + activity.minimum + '명부터'].filter(Boolean).join(' · ')}</T>
    {options.map((option) => {
      const label = sessionTime(option.date) + ' · 가능 ' + option.votes + '명'
        + (option.selected ? ' · 선택됨' : ' · 선택하기')
        + (leading || !activity.system && options.length > 1 && best > 0 && option.votes === best ? ' · 최다 선택' : '');
      return <Button key={option.date} label={label} compact variant={option.selected ? 'primary' : 'secondary'}
        disabled={vote.isPending} onPress={() => {
          const choices = options.filter((candidate) => candidate.index === option.index ? !candidate.selected : candidate.selected)
            .map((candidate) => candidate.index);
          vote.mutate({ rpc: 'friend_activity', action: 'vote', body: { room, id: activity.id, choices } });
        }} />;
    })}
    {vote.isPending && <T type="small" accessibilityLiveRegion="polite">가능 시간을 저장하고 있어요.</T>}
    <ErrorText error={vote.error} />
    {(ready && (activity.mine || activity.system) || partial) && <NavRow href={{ pathname: '/group-activity/[id]', params: { id: activity.id } }}
      push title={partial ? '2인 활동으로 장소 정하기' : '최종 장소 정하기'} icon="calendar" />}
  </>;
}
