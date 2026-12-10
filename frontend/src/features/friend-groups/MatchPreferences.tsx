import { useState } from 'react';
import { Button, Card, Choice, Field, Heading, NavRow, Row, T } from '@/components/ui';
import { interests } from '@/lib/config';
import type { Self } from '@/lib/types';
import { IntroCard } from './IntroCard';
import { occupations, purposes, schedules, type Preferences } from './api';

type Privacy = Pick<Preferences, 'shareBasics' | 'sharePhoto' | 'receive'>;
type Draft = Omit<Preferences, 'occupation'> & { occupation: Preferences['occupation'] | null };

const steps = ['어떤 친구를 만나고 싶나요?', '함께 무엇을 하고 싶나요?', '어떤 정보를 공개할까요?'];
const distanceOptions = [1, 3, 5, 10];
const budgetOptions = [0, 5000, 10000, 20000];
const toggle = <Value,>(items: Value[], item: Value) => items.includes(item)
  ? items.filter((value) => value !== item) : [...items, item];

function profileDefaults(self?: Self): Draft {
  const age = self?.age ?? 22;
  return {
    minAge: Math.max(19, Math.min(99, age - 3)), maxAge: Math.max(19, Math.min(99, age + 3)),
    km: 5, schedule: [], occupation: null, purpose: 'friend', interests: self?.interests ?? [],
    budget: 10000, shareBasics: false, sharePhoto: false, receive: false,
  };
}

export function PrivacyChoices({ current, change }: { current: Privacy; change: (next: Privacy) => void }) {
  const labels = { shareBasics: '나이·성별·지역·직업 공개', sharePhoto: '프로필 사진 공개', receive: '그룹원의 개인 요청 받기' };
  return <Row style={{ flexWrap: 'wrap' }}>
    {(Object.keys(labels) as (keyof Privacy)[]).map((key) =>
      <Choice key={key} label={labels[key]} active={current[key]} onPress={() => change({ ...current, [key]: !current[key] })} />)}
  </Row>;
}

export function MatchPreferences({ prefs, self, profileReady, pending, submit, close }: {
  prefs?: Preferences; self?: Self; profileReady: boolean; pending: boolean; submit: (next: Preferences) => void; close: () => void;
}) {
  const [draft, setDraft] = useState<Draft>(() => prefs ?? profileDefaults(self));
  const [step, setStep] = useState(0);
  const [ageOpen, setAgeOpen] = useState(false);
  const [consent, setConsent] = useState(false);
  const [disclosure, setDisclosure] = useState(false);
  const [min, setMin] = useState(String(draft.minAge));
  const [max, setMax] = useState(String(draft.maxAge));
  const [km, setKm] = useState(String(draft.km));
  const [budget, setBudget] = useState(String(draft.budget));
  const [ownDistance, setOwnDistance] = useState(!distanceOptions.includes(draft.km));
  const [ownBudget, setOwnBudget] = useState(!budgetOptions.includes(draft.budget));
  const [minAge, maxAge, distance, spend] = [min, max, km, budget].map(Number);
  const validAge = /^\d+$/.test(min) && /^\d+$/.test(max) && minAge >= 19 && maxAge <= 99 && maxAge >= minAge;
  const validDistance = /^\d+$/.test(km) && distance >= 1 && distance <= 30;
  const validBudget = /^\d+$/.test(budget) && spend <= 200000;
  const settings = (next: Partial<Draft>) => setDraft((current) => ({ ...current, ...next }));
  const publicRegion = self?.region?.match(/^[가-힣]{1,12}[구동읍면시군]$/)?.[0] ?? null;
  return <Card>
    <Heading title={steps[step]} subtitle={`${step + 1} / 3 · 친구 그룹 조건`} />
    {step === 0 && <>
      <T>{self?.region ?? '생활권 설정 필요'} · 희망 나이 {min || '–'}~{max || '–'}세</T>
      <Button label={ageOpen ? '나이 범위 접기' : '나이 범위 수정'} variant="ghost" compact onPress={() => setAgeOpen(!ageOpen)} />
      {ageOpen && <Row style={{ flexWrap: 'wrap' }}>
        <Field label="최소 나이" value={min} onChangeText={setMin} keyboardType="number-pad" maxLength={2} />
        <Field label="최대 나이" value={max} onChangeText={setMax} keyboardType="number-pad" maxLength={2} />
      </Row>}
      <NavRow href="/settings?section=location" title="생활권 확인 또는 수정" icon="map-pin" />
      <T type="h3">이동 범위 · 직선 거리</T>
      <Row style={{ flexWrap: 'wrap' }}>
        {distanceOptions.map((value) => <Choice key={value} label={value + 'km'} active={!ownDistance && distance === value}
          onPress={() => { setKm(String(value)); setOwnDistance(false); }} />)}
        <Choice label="거리 직접 설정" active={ownDistance} onPress={() => setOwnDistance(true)} />
      </Row>
      {ownDistance && <Field label="최대 직선 거리 (1–30km)" value={km} onChangeText={setKm} keyboardType="number-pad" maxLength={2} />}
      <T type="h3">만남 목적</T>
      <Row style={{ flexWrap: 'wrap' }}>{Object.entries(purposes).map(([id, label]) =>
        <Choice key={id} label={label} active={draft.purpose === id} onPress={() => settings({ purpose: id as Preferences['purpose'] })} />)}</Row>
    </>}
    {step === 1 && <>
      <T type="h3">가능한 시간 · 필수, 복수 선택</T>
      <Row style={{ flexWrap: 'wrap' }}>{(Object.keys(schedules) as (keyof typeof schedules)[]).map((key) => <Choice key={key}
        label={schedules[key]} active={draft.schedule.includes(key)} onPress={() => settings({ schedule: toggle(draft.schedule, key) })} />)}</Row>
      <T type="h3">관심사 · 선택</T>
      <Row style={{ flexWrap: 'wrap' }}>{interests.map(({ id, label }) => <Choice key={id} label={label}
        active={draft.interests.includes(id)} onPress={() => settings({ interests: toggle(draft.interests, id) })} />)}</Row>
      <T type="h3">활동당 예산</T>
      <Row style={{ flexWrap: 'wrap' }}>
        {budgetOptions.map((value) => <Choice key={value} label={value ? value.toLocaleString('ko-KR') + '원 이하' : '무료'}
          active={!ownBudget && spend === value} onPress={() => { setBudget(String(value)); setOwnBudget(false); }} />)}
        <Choice label="예산 직접 설정" active={ownBudget} onPress={() => setOwnBudget(true)} />
      </Row>
      {ownBudget && <Field label="활동당 최대 비용 (원)" value={budget} onChangeText={setBudget} keyboardType="number-pad" maxLength={6} />}
    </>}
    {step === 2 && <>
      <T type="h3">내 직업군 · 필수</T>
      <Row style={{ flexWrap: 'wrap' }}>{(Object.keys(occupations) as (keyof typeof occupations)[]).map((key) =>
        <Choice key={key} label={occupations[key]} active={draft.occupation === key} onPress={() => settings({ occupation: key })} />)}</Row>
      <Choice label="그룹원의 개인 요청 받기" active={draft.receive} onPress={() => settings({ receive: !draft.receive })} />
      <T type="h3">그룹원이 볼 소개 카드</T>
      <IntroCard person={{ photo: self?.photo ?? null, age: self?.age ?? null,
        gender: self?.gender === '미공개' ? null : self?.gender ?? null, region: publicRegion, occupation: draft.occupation }} />
      {!profileReady && <>
        <T>인증된 얼굴 사진, 성별, 행정구역 단위의 생활권을 확인해 주세요.</T>
        <NavRow href="/settings?section=profile" title="프로필 설정 열기" icon="user" />
        <NavRow href="/settings?section=location" title="생활권 설정 열기" icon="map-pin" />
      </>}
      {self?.photo?.startsWith('fixture:') && <T type="small">체험용 사진과 인증 상태예요.</T>}
      <Choice label="그룹이 열리면 같은 그룹원에게 위 다섯 항목을 공개하는 데 동의해요"
        active={disclosure} onPress={() => setDisclosure(!disclosure)} />
      <Choice label="내 생활권과 조건을 그룹 매칭에 사용하는 데 동의해요" active={consent} onPress={() => setConsent(!consent)} />
    </>}
    {step < 2 ? <Button label="다음" disabled={step === 0 ? !validAge || !validDistance : !validBudget || !draft.schedule.length}
      onPress={() => setStep(step + 1)} /> : <Button label="이 조건으로 매칭 대기"
      disabled={!draft.occupation || !consent || !disclosure || !profileReady} busy={pending} onPress={() => {
        if (draft.occupation) submit({ ...draft, occupation: draft.occupation, minAge, maxAge, km: distance, budget: spend,
          shareBasics: true, sharePhoto: true });
      }} />}
    <Row>
      {step > 0 && <Button label="이전" variant="secondary" onPress={() => setStep(step - 1)} />}
      <Button label="닫기" variant="ghost" onPress={close} />
    </Row>
  </Card>;
}
