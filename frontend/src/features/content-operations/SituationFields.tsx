import { useState } from 'react';
import { Button, Choice, Field, Row, T } from '@/components/ui';
import { purposeLabels } from '@/features/meeting-intents/contract';
import { situationIcons, situationMetadata, type SituationMetadata } from '@/features/situations/contract';

export const defaultSituation: SituationMetadata = {
  description: '', icon: 'users', purpose: 'friend', availability: [], days: [], hours: [], months: [], tags: [],
  modes: ['E', 'I'], requires: 'offline', representative: false, priority: 0, enabled: true,
};
const iconLabels = ['카페', '아침', '밤', '운동', '공부', '전시', '쇼핑', '산책', '친구', '시즌', '게임'];
const days = ['월', '화', '수', '목', '금', '토', '일'];
const requirements = [
  ['offline', '오프라인 만남'], ['activities', '놀거리 기능'], ['voice', '통화 (미지원)'],
  ['online', '온라인 (미지원)'], ['dating', '연애 (미지원)'],
] as const;
const numbers = (text: string) => text.split(',').map((part) => part.trim()).filter(Boolean).map(Number);

export function SituationFields({ value, onChange, advanced, setAdvanced }: {
  value: SituationMetadata; onChange: (value: SituationMetadata) => void; advanced: boolean; setAdvanced: (value: boolean) => void;
}) {
  const [hours, setHours] = useState(value.hours.join(', '));
  const [months, setMonths] = useState(value.months.join(', '));
  const [tags, setTags] = useState(value.tags.join(', '));
  const [priority, setPriority] = useState(String(value.priority));
  const [slots, setSlots] = useState(value.availability.map((slot) =>
    'weekday' in slot ? [slot.weekday, slot.startTime, slot.endTime].join(' ') : '').join('\n'));
  const update = <K extends keyof SituationMetadata>(key: K, field: SituationMetadata[K]) => onChange({ ...value, [key]: field });
  return <>
    <Field label="카드 설명" value={value.description} onChangeText={(text) => update('description', text)} maxLength={120} />
    <T>카드 아이콘</T>
    <Row style={{ flexWrap: 'wrap' }}>{situationIcons.map((icon, index) => <Choice key={icon} label={iconLabels[index]}
      active={value.icon === icon} onPress={() => update('icon', icon)} />)}</Row>
    <T>만남 목적</T>
    <Row style={{ flexWrap: 'wrap' }}>{Object.entries(purposeLabels).map(([purpose, label]) => <Choice key={purpose} label={label}
      active={value.purpose === purpose} onPress={() => update('purpose', purpose as SituationMetadata['purpose'])} />)}</Row>
    <Row style={{ flexWrap: 'wrap' }}>
      <Choice label="홈에서 노출" active={value.enabled} onPress={() => update('enabled', !value.enabled)} />
      <Choice label="대표 상황으로 고정" active={value.representative} onPress={() => update('representative', !value.representative)} />
    </Row>
    <Button label={advanced ? '시간·노출 설정 접기' : '시간·노출 설정'} variant="ghost" compact onPress={() => setAdvanced(!advanced)} />
    {advanced && <>
      <T>우선 추천 요일</T>
      <Row style={{ flexWrap: 'wrap' }}>{days.map((day, index) => <Choice key={day} label={day}
        active={value.days.includes(index + 1)}
        onPress={() => update('days', value.days.includes(index + 1)
          ? value.days.filter((item) => item !== index + 1) : [...value.days, index + 1])} />)}</Row>
      <Field label="우선 추천 시간대 (0–23시, 쉼표로 구분)" value={hours}
        onChangeText={(text) => { setHours(text); update('hours', numbers(text)); }} />
      <Field label="노출 월 (1–12, 쉼표로 구분)" value={months}
        onChangeText={(text) => { setMonths(text); update('months', numbers(text)); }} />
      <Field label="노출 시작 (예: 2026-12-01T00:00:00+09:00)" value={value.startsAt ?? ''}
        onChangeText={(text) => update('startsAt', text || undefined)} autoCapitalize="none" />
      <Field label="노출 종료 (예: 2027-01-01T00:00:00+09:00)" value={value.endsAt ?? ''}
        onChangeText={(text) => update('endsAt', text || undefined)} autoCapitalize="none" />
      <Field label="기본 주간 시간 (한 줄에 하나, 예: 6 10:00 17:00)" multiline value={slots} autoCapitalize="none"
        onChangeText={(text) => {
          setSlots(text);
          update('availability', text.split('\n').filter((line) => line.trim()).map((line) => {
            const [weekday, startTime = '', endTime = '', ...extra] = line.trim().split(/\s+/);
            return { weekday: extra.length ? 0 : Number(weekday), startTime, endTime };
          }));
        }} />
      <Field label="추천 태그 (영문, 쉼표로 구분)" value={tags} autoCapitalize="none"
        onChangeText={(text) => { setTags(text); update('tags', text.split(',').map((part) => part.trim()).filter(Boolean)); }} />
      <Field label="추천 우선순위 (-100~100)" value={priority}
        onChangeText={(text) => { setPriority(text); update('priority', text.trim() ? Number(text) : 0); }} />
      <T>공개 모드</T>
      <Row style={{ flexWrap: 'wrap' }}>{([['E', 'E 모드'], ['I', 'I 모드'], ['both', '두 모드 모두']] as const).map(([mode, label]) =>
        <Choice key={mode} label={label} active={mode === 'both' ? value.modes.length === 2 : value.modes.length === 1 && value.modes.includes(mode)}
          onPress={() => update('modes', mode === 'both' ? ['E', 'I'] : [mode])} />)}</Row>
      <T>필요한 기능</T>
      <Row style={{ flexWrap: 'wrap' }}>{requirements.map(([feature, label]) =>
        <Choice key={feature} label={label} active={value.requires === feature} onPress={() => update('requires', feature)} />)}</Row>
      {!situationMetadata.safeParse(value).success && <T accessibilityLiveRegion="polite">카드 설명과 시간·노출 조건을 확인해 주세요.</T>}
    </>}
  </>;
}
