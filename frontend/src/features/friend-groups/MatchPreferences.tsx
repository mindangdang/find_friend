import { useState } from 'react';
import { Button, Card, Choice, Field, Heading, NavRow, Row, T } from '@/components/ui';
import { occupations, purposes, schedules, type Preferences } from './api';

const defaults: Preferences = {
  minAge: 19, maxAge: 39, km: 5, schedule: [], occupation: 'student', purpose: 'friend',
  budget: 15000, shareBasics: false, sharePhoto: false, receive: false,
};
type Privacy = Pick<Preferences, 'shareBasics' | 'sharePhoto' | 'receive'>;

export function PrivacyChoices({ current, change }: { current: Privacy; change: (next: Privacy) => void }) {
  const labels = { shareBasics: '나이·성별·지역·직업 공개', sharePhoto: '프로필 사진 공개', receive: '그룹원의 개인 요청 받기' };
  return <Row style={{ flexWrap: 'wrap' }}>
    {(Object.keys(labels) as (keyof Privacy)[]).map((key) =>
      <Choice key={key} label={labels[key]} active={current[key]} onPress={() => change({ ...current, [key]: !current[key] })} />)}
  </Row>;
}

export function MatchPreferences({ prefs = defaults, pending, submit, close }: {
  prefs?: Preferences; pending: boolean; submit: (next: Preferences) => void; close: () => void;
}) {
  const [draft, setDraft] = useState(prefs);
  const [min, setMin] = useState(String(prefs.minAge));
  const [max, setMax] = useState(String(prefs.maxAge));
  const [distance, setDistance] = useState(String(prefs.km));
  const [budget, setBudget] = useState(String(prefs.budget));
  const [consent, setConsent] = useState(false);
  const values = [min, max, distance, budget].map(Number);
  const [minAge, maxAge, km, spend] = values;
  const valid = [min, max, distance, budget].every((value) => /^\d+$/.test(value))
    && minAge >= 19 && maxAge <= 99 && maxAge >= minAge && km >= 1 && km <= 30 && spend <= 200000;
  return <Card>
    <Heading title="친구 그룹 조건" subtitle="서로의 나이·거리 조건이 맞고, 가능 시간대가 겹치는 사람을 찾아요." />
    <Field label="그룹원 최소 나이 (19세부터)" value={min} onChangeText={setMin} keyboardType="number-pad" maxLength={2} />
    <Field label="그룹원 최대 나이" value={max} onChangeText={setMax} keyboardType="number-pad" maxLength={2} />
    <Field label="최대 직선 거리 (1–30km)" value={distance} onChangeText={setDistance} keyboardType="number-pad" maxLength={2} />
    <Field label="활동당 원하는 최대 비용 (원)" value={budget} onChangeText={setBudget} keyboardType="number-pad" maxLength={6} />
    <T type="h3">가능한 시간</T>
    <Row style={{ flexWrap: 'wrap' }}>
      {(Object.keys(schedules) as (keyof typeof schedules)[]).map((key) => <Choice key={key} label={schedules[key]}
        active={draft.schedule.includes(key)} onPress={() => setDraft({ ...draft,
          schedule: draft.schedule.includes(key) ? draft.schedule.filter((slot) => slot !== key) : [...draft.schedule, key] })} />)}
    </Row>
    <T type="h3">직업군</T>
    <Row style={{ flexWrap: 'wrap' }}>{(Object.keys(occupations) as (keyof typeof occupations)[]).map((key) =>
      <Choice key={key} label={occupations[key]} active={draft.occupation === key} onPress={() => setDraft({ ...draft, occupation: key })} />)}</Row>
    <T type="h3">만남 목적</T>
    <Row style={{ flexWrap: 'wrap' }}>{(Object.keys(purposes) as (keyof typeof purposes)[]).map((key) =>
      <Choice key={key} label={purposes[key]} active={draft.purpose === key} onPress={() => setDraft({ ...draft, purpose: key })} />)}</Row>
    <T type="h3">수락한 그룹에 공개할 정보</T>
    <PrivacyChoices current={draft} change={(next) => setDraft({ ...draft, ...next })} />
    <NavRow href="/settings?section=location" title="생활권 확인 또는 수정" icon="map-pin" />
    <Choice label="내 생활권과 조건을 그룹 매칭에 사용하는 데 동의해요" active={consent} onPress={() => setConsent(!consent)} />
    {!valid && <T type="small">나이, 이동 거리와 예산의 범위를 확인해 주세요.</T>}
    <Button label="이 조건으로 매칭 대기" disabled={!valid || !consent || draft.schedule.length === 0} busy={pending}
      onPress={() => submit({ ...draft, minAge, maxAge, km, budget: spend })} />
    <Button label="닫기" variant="ghost" onPress={close} />
  </Card>;
}
