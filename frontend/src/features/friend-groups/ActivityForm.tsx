import { randomUUID } from 'expo-crypto';
import { useState } from 'react';
import { Button, Card, Choice, ErrorText, Field, Heading, Row, T } from '@/components/ui';
import { ActivityDatePicker } from './ActivityDatePicker';
import { activityTemplates, isCandidate, nextCandidate, preferredCandidate } from './activity-planning';
import { useFriendAction, type FriendActivity } from './api';

export function ActivityForm({ room, peer, now, close, groupSize, template, schedules, reschedule }: {
  room: string; peer?: string; now?: string; close: () => void; groupSize: number; template?: string; schedules?: string[];
  reschedule?: Pick<FriendActivity, 'title' | 'budget' | 'costNote' | 'minutes' | 'minimum'>;
}) {
  const [request] = useState(randomUUID);
  const [kind, setKind] = useState(template ?? 'custom');
  const initial = activityTemplates.find((item) => item.id === kind);
  const [title, setTitle] = useState(reschedule?.title ?? (initial?.id === 'custom' ? '' : initial?.title ?? ''));
  const [venue, setVenue] = useState('');
  const [budget, setBudget] = useState(String(reschedule?.budget ?? 0));
  const [cost, setCost] = useState(reschedule?.costNote ?? initial?.cost ?? '');
  const [minutes, setMinutes] = useState(String(reschedule?.minutes ?? initial?.minutes ?? 60));
  const [minimum, setMinimum] = useState(Math.min(reschedule?.minimum ?? 3, Math.max(2, groupSize)));
  const [advanced, setAdvanced] = useState(false);
  const [loadedAt] = useState(Date.now);
  const current = now ? Date.parse(now) : loadedAt;
  const [dates, setDates] = useState(() => [preferredCandidate(current, schedules)]);
  const write = useFriendAction();
  const valid = title.trim().length >= 2 && venue.trim().length >= 2 && /^\d+$/.test(budget) && Number(budget) <= 1000000
    && /^\d+$/.test(minutes) && Number(minutes) >= 15 && Number(minutes) <= 480
    && dates.every((value) => isCandidate(value, current)) && new Set(dates.map(Date.parse)).size === dates.length;
  return <Card>
    <Heading title={peer ? '2인 활동 제안' : reschedule ? '다른 시간 제안' : '그룹 활동 제안'}
      subtitle={peer ? '무료 제안 · 두 사람이 같은 시간에 동의하면 확정할 수 있어요.' : '가능한 시간에 투표하면 제안자가 최종 일정을 확정해요.'} />
    <Row style={{ flexWrap: 'wrap' }}>
      {activityTemplates.map((item) => <Choice key={item.id} label={item.title} active={kind === item.id} onPress={() => {
        setKind(item.id);
        setTitle(item.id === 'custom' ? '' : item.title);
        setMinutes(String(item.minutes));
        setCost(item.cost);
      }} />)}
    </Row>
    {(kind === 'custom' || advanced) && <Field label="활동 이름" value={title} onChangeText={setTitle} maxLength={80} />}
    <Field label="만나는 장소" value={venue} onChangeText={setVenue} maxLength={120} />
    <T type="small">{minutes}분 · {peer ? 2 : minimum}명부터 · {cost || (Number(budget) ? '1인 예상 ' + Number(budget).toLocaleString('ko-KR') + '원' : '무료')}</T>
    <Button label={advanced ? '상세 옵션 접기' : '시간·비용·인원 상세 설정'} compact variant="ghost" onPress={() => setAdvanced(!advanced)} />
    {advanced && <>
      <Field label="1인 예상 비용 (원)" value={budget} onChangeText={setBudget} maxLength={7} keyboardType="number-pad" />
      <Field label="별도 비용 안내" value={cost} onChangeText={setCost} maxLength={120} />
      <Field label="예상 소요 시간 (분)" value={minutes} onChangeText={setMinutes} maxLength={3} keyboardType="number-pad" />
      {!peer && <Row style={{ flexWrap: 'wrap' }}>
        {Array.from({ length: Math.max(1, Math.min(6, groupSize) - 1) }, (_, index) => index + 2)
          .map((count) => <Choice label={'최소 ' + count + '명'} key={count} active={minimum === count} onPress={() => setMinimum(count)} />)}
      </Row>}
    </>}
    {dates.map((date, index) => <Row key={index} style={{ flexDirection: 'column', alignItems: 'stretch', gap: 6 }}>
      <T type="h3">일정 {index + 1}</T>
      <ActivityDatePicker value={date} now={current}
        onChange={(value) => setDates((items) => items.map((item, position) => position === index ? value : item))} />
    </Row>)}
    <Row style={{ flexWrap: 'wrap' }}>
      {dates.length < 3 && <Button label="일정 후보 추가" compact variant="secondary"
        disabled={!isCandidate(nextCandidate(current, dates), current)} onPress={() => setDates([...dates, nextCandidate(current, dates)])} />}
      {dates.length > 1 && <Button label="마지막 후보 삭제" compact variant="ghost" onPress={() => setDates(dates.slice(0, -1))} />}
    </Row>
    <ErrorText error={write.error} />
    <Button label="활동 투표 열기" busy={write.isPending} disabled={!valid} onPress={() => write.mutate({
      rpc: 'friend_activity', action: 'propose', body: { room, id: request, peer, title: title.trim(), venue: venue.trim(),
        budget: Number(budget), costNote: cost.trim(), minutes: Number(minutes), minimum: peer ? 2 : minimum, options: dates },
    }, { onSuccess: close })} />
    <Button label="작성 닫기" variant="ghost" onPress={close} />
  </Card>;
}
