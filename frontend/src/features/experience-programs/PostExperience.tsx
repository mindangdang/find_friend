import { peopleHref } from '@/features/people-discovery/api';
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Badge, Button, Card, Choice, Empty, ErrorText, Field, Heading, NavRow, Row, Screen, Skeleton, T } from '@/components/ui';
import { useApp } from '@/lib/api';
import { useProgramCommand, useSessionPreferences } from './api';
import { ActivityField, localSchedule, ScheduleField, scheduleInput } from './ProgramFields';
import { AfterActivity } from './ExperienceConnections';
import { modes, programId, styles, type AfterSession } from './contract';

const modeLabels = ['독립 참여', '같이 참여 선호', '함께할 때만 참여'];
const styleLabels = ['활동 중심', '가벼운 교류', '꾸준히 교류'];

export default function PostExperience() {
  const { id = '', mode } = useLocalSearchParams<{ id?: string; mode?: string }>();
  if (!programId.safeParse(id).success) return <Screen back pageWidth={680}>
    <Empty title="일정을 찾을 수 없어요" icon="calendar" />
  </Screen>;
  return <Screen back pageWidth={680}>
    <Heading title={mode === 'live' ? '지금 함께하는 회차' : '활동 마무리'} />
    <AfterActivity key={id + ':' + mode} session={id} initial={mode === 'recall' || mode === 'live' ? 'recall' : undefined} />
    {mode !== 'live' && <FollowUp id={id} />}
  </Screen>;
}

function FollowUp({ id }: { id: string }) {
  const uid = useApp((state) => state.uid);
  const query = useSessionPreferences(id);
  const [shown, setShown] = useState(false);
  return <>
    {query.isPending && <Skeleton />}
    <ErrorText error={query.error} retry={() => void query.refetch()} />
    {query.data && <>
      <Button label={shown ? '다음 활동 설정 접기' : '다음엔 이거 같이 해볼까요?'} variant="secondary" onPress={() => setShown(!shown)} />
      {shown && <Responses key={uid + ':' + id} session={query.data} />}
    </>}
  </>;
}

function Responses({ session }: { session: AfterSession }) {
  const pref = session.preference;
  const [activity, setActivity] = useState(pref?.activity ?? '');
  const [from, setFrom] = useState(pref ? scheduleInput(pref.available_from) : '');
  const [to, setTo] = useState(pref ? scheduleInput(pref.available_to) : '');
  const [budget, setBudget] = useState(pref ? String(pref.budget) : '');
  const [mode, setMode] = useState<(typeof modes)[number]>(pref?.mode ?? 'INDEPENDENT');
  const [partner, setPartner] = useState(pref?.partner ?? '');
  const [style, setStyle] = useState<(typeof styles)[number]>(pref?.style ?? 'ACTIVITY');
  const [activityScore, setActivityScore] = useState(session.feedback?.activity ?? 0);
  const [groupScore, setGroupScore] = useState(session.feedback?.group_score ?? 0);
  const [alone, setAlone] = useState<boolean | null>(session.feedback?.would_return_alone ?? null);
  const [notice, setNotice] = useState('');
  const save = useProgramCommand();
  const eligible = session.people.filter((person) => person.selected);
  const acceptable = mode === 'INDEPENDENT' || eligible.some((person) => person.id === partner);
  const start = localSchedule(from);
  const end = localSchedule(to);
  const amounts = /^\d{1,7}$/.test(budget) && Number(budget) <= 2_000_000;
  const saved = () => setNotice('응답을 저장했어요.');
  return <>
    <Card>
      <Heading title="다시 함께하고 싶은 사람" subtitle="내 선택은 비공개예요. 서로 선택한 사람에게만 상호 의사가 보여요." />
      <NavRow href={peopleHref('attended', session.id)} title="함께 참석한 사람 찾기" icon="users" />
      {!session.people.length && <T>지금 선택할 수 있는 함께한 사람이 없어요. 다음 활동만 선택할 수 있어요.</T>}
      {session.people.map((person) => <Row key={person.id} style={{ flexWrap: 'wrap' }}>
        <Choice label={person.nickname + ' 선택'} active={person.selected} onPress={() =>
          save.mutate({ action: 'after_choice', body: { id: session.id, peer: person.id, enabled: !person.selected } })} />
        {person.mutual && <Badge tone="success">서로 선택</Badge>}
      </Row>)}
      {session.people.some((person) => person.mutual) &&
        <NavRow href="/meeting-opportunities?mode=people" title="기존 함께할 활동 찾기" icon="calendar" />}
    </Card>
    <Card>
      <Heading title="다음에 할 활동과 조건" />
      <ActivityField label="다음 활동" value={activity} onChange={setActivity} />
      <ScheduleField label="참여 가능 기간 시작" value={from} onChange={setFrom} />
      <ScheduleField label="참여 가능 기간 종료" value={to} onChange={setTo} />
      <Field label="최대 참가비 (원)" keyboardType="number-pad" value={budget} onChangeText={setBudget} maxLength={7} />
      <T type="h3">교류 방식</T>
      <Row style={{ flexWrap: 'wrap' }}>{styles.map((value, index) => <Choice key={value}
        label={styleLabels[index]} active={style === value} onPress={() => setStyle(value)} />)}</Row>
      <T type="h3">공동 참여 조건</T>
      <Row style={{ flexWrap: 'wrap' }}>{modes.map((value, index) => <Choice key={value}
        label={modeLabels[index]} active={mode === value} onPress={() => setMode(value)} />)}</Row>
      {mode !== 'INDEPENDENT' && <Row style={{ flexWrap: 'wrap' }}>{eligible.map((person) =>
        <Choice key={person.id} label={person.nickname + ' 지정'} active={partner === person.id} onPress={() => setPartner(person.id)} />)}</Row>}
      <Button label="다음 활동 선호 저장" busy={save.isPending} disabled={!activity || !start || !end || start >= end || !amounts || !acceptable}
        onPress={() => save.mutate({ action: 'preference', body: { id: session.id, activity, from: start, to: end, budget: Number(budget),
          mode, style, peer: mode === 'INDEPENDENT' ? null : partner } }, { onSuccess: saved })} />
      <Button label="선호 응답 건너뛰기" variant="ghost" busy={save.isPending}
        onPress={() => save.mutate({ action: 'skip_preference', body: { id: session.id } }, { onSuccess: () => setNotice('선호 응답 없이 계속할 수 있어요.') })} />
    </Card>
    <Card>
      <Heading title="오늘 체험은 어땠나요?" />
      <Score label="활동 만족도" value={activityScore} set={setActivityScore} />
      <Score label="함께한 사람과 집단 만족도" value={groupScore} set={setGroupScore} />
      <T type="h3">원하는 상대가 없더라도 다시 참여할 의향이 있나요?</T>
      <Row><Choice label="다시 참여하고 싶어요" active={alone === true} onPress={() => setAlone(true)} />
        <Choice label="지금은 없어요" active={alone === false} onPress={() => setAlone(false)} /></Row>
      <Button label="체험 만족도 저장" busy={save.isPending} disabled={!activityScore || !groupScore || alone === null}
        onPress={() => save.mutate({ action: 'feedback', body: { id: session.id,
          activityScore, groupScore, wouldReturnAlone: alone } }, { onSuccess: saved })} />
    </Card>
    {notice && <T accessibilityLiveRegion="polite">{notice}</T>}
    <ErrorText error={save.error} />
  </>;
}

function Score({ label, value, set }: { label: string; value: number; set: (n: number) => void }) {
  return <><T type="h3">{label}</T>
    <Row style={{ flexWrap: 'wrap' }}>{[1, 2, 3, 4, 5].map((n) => <Choice key={n} label={label + ' ' + n + '점'}
      active={n === value} onPress={() => set(n)} />)}</Row>
  </>;
}
