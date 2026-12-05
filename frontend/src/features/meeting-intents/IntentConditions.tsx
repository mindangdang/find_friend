import { useState } from 'react';
import { View } from 'react-native';
import { Button, Card, Choice, Field, Row, T, useColors } from '@/components/ui';
import { conditionLabels, frequencyLabels, purposeLabels, type IntentAvailability, type IntentSearch } from './contract';

const weekdays = ['월', '화', '수', '목', '금', '토', '일'];

function dateAt(value: string) {
  const match = value.trim().match(/^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/);
  if (!match) return null;
  const [y, m, d, h, mm] = match.slice(1).map(Number);
  const date = new Date(y, m - 1, d, h, mm);
  return date.getFullYear() === y && date.getMonth() === m - 1 && date.getDate() === d && date.getHours() === h && date.getMinutes() === mm
    ? date.toISOString() : null;
}

export function IntentConditions({ value, onChange, forSearch = false }: {
  value: IntentSearch; onChange: (next: IntentSearch) => void; forSearch?: boolean;
}) {
  const colors = useColors();
  const [open, setOpen] = useState(false);
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [day, setDay] = useState<number>();
  const [slotError, setSlotError] = useState('');
  const change = (patch: Partial<IntentSearch>) => onChange({ ...value, ...patch });
  const removeSlot = (index: number) => {
    const availability = value.availability.filter((_, i) => i !== index);
    change({ availability, scheduleCondition: availability.length ? value.scheduleCondition : 'unknown' });
  };
  const add = () => {
    let slot: IntentAvailability | undefined;
    if (day) {
      const valid = /^([01]\d|2[0-3]):[0-5]\d$/;
      if (valid.test(start) && valid.test(end) && start < end) slot = { weekday: day, startTime: start, endTime: end };
    } else {
      const from = dateAt(start), to = dateAt(end);
      if (from && to && from < to && Date.parse(to) - Date.parse(from) <= 7 * 86400000) slot = { start: from, end: to };
    }
    if (!slot || value.availability.some((item) => JSON.stringify(item) === JSON.stringify(slot))) {
      setSlotError('서로 다른 시작과 종료 시간을 순서대로 입력해 주세요. 날짜 후보는 최대 7일이에요.');
      return;
    }
    change({ availability: [...value.availability, slot], scheduleCondition: value.scheduleCondition === 'required' ? 'required' : 'preferred' });
    setStart(''); setEnd(''); setSlotError('');
  };
  return <Card>
    <Button label={open ? '세부 조건 접기' : '시간·빈도 등 세부 조건'} variant="ghost" compact onPress={() => setOpen(!open)} />
    {!open && (value.availability.length > 0 || value.frequency !== 'undecided' || Boolean(value.region)) && <T color={colors.textSecondary}>
      {[value.availability.length ? `가능한 시간 ${value.availability.length}개` : '', value.frequency !== 'undecided' ? frequencyLabels[value.frequency] : '', value.region].filter(Boolean).join(' · ')}
    </T>}
    {open && <>
      <T type="h3">만남 목적</T>
      <Row style={{ flexWrap: 'wrap' }}>
        {forSearch && <Choice label="모든 목적" active={!value.purpose} onPress={() => change({ purpose: undefined })} />}
        {Object.entries(purposeLabels).map(([key, label]) => <Choice key={key} label={label} active={value.purpose === key}
          onPress={() => change({ purpose: key as IntentSearch['purpose'] })} />)}
      </Row>
      <T type="small" color={colors.textSecondary}>오프라인에서 만나요.</T>
      <T type="h3">가능한 시간</T>
      <Row style={{ flexWrap: 'wrap' }}>{Object.entries(conditionLabels).map(([key, label]) => <Choice key={key} label={label}
        active={value.scheduleCondition === key} onPress={() => {
          const scheduleCondition = key as IntentSearch['scheduleCondition'];
          if (scheduleCondition === 'preferred' || scheduleCondition === 'required') {
            if (value.availability.length) change({ scheduleCondition }); else setSlotError('시간을 먼저 추가해 주세요.');
          } else { change({ scheduleCondition, availability: [] }); setSlotError(''); }
        }} />)}</Row>
      {value.availability.map((slot, index) => <Row key={JSON.stringify(slot)} style={{ flexWrap: 'wrap' }}>
        <T style={{ flex: 1 }}>{'weekday' in slot ? `매주 ${weekdays[slot.weekday - 1]}요일 ${slot.startTime}~${slot.endTime}`
          : `${new Date(slot.start).toLocaleString('ko-KR')} ~ ${new Date(slot.end).toLocaleString('ko-KR')}`}</T>
        <Button label={`시간 ${index + 1} 삭제`} compact variant="ghost" onPress={() => removeSlot(index)} />
      </Row>)}
      {value.availability.length < 6 && <>
        <Row style={{ flexWrap: 'wrap' }}>
          <Choice label="날짜 지정" active={!day} onPress={() => setDay(undefined)} />
          {weekdays.map((label, index) => <Choice key={label} label={`${label}요일`} active={day === index + 1} onPress={() => setDay(index + 1)} />)}
        </Row>
        <T type="small" color={colors.textSecondary}>{value.timezone} · {day ? 'HH:mm' : 'YYYY-MM-DD HH:mm'}</T>
        <Row style={{ flexWrap: 'wrap' }}>
          <View style={{ flexGrow: 1, minWidth: 135 }}><Field label="가능 시작" value={start} onChangeText={setStart} /></View>
          <View style={{ flexGrow: 1, minWidth: 135 }}><Field label="가능 종료" value={end} onChangeText={setEnd} /></View>
        </Row>
        <Button label="가능한 시간 추가" compact variant="secondary" onPress={add} />
      </>}
      {Boolean(slotError) && <T accessibilityLiveRegion="polite">{slotError}</T>}
      <T type="h3">만남 빈도</T>
      <Row style={{ flexWrap: 'wrap' }}>{Object.entries(frequencyLabels).map(([key, label]) =>
        <Choice key={key} label={label} active={value.frequency === key} onPress={() => change({
          frequency: key as IntentSearch['frequency'], frequencyCondition: key === 'undecided' ? 'unknown' : 'preferred',
        })} />)}</Row>
      <Row style={{ flexWrap: 'wrap' }}>
        <Choice label="빈도는 유연해요" active={value.frequencyCondition === 'flexible'} onPress={() => change({ frequencyCondition: 'flexible' })} />
        {value.frequency !== 'undecided' && <>
          <Choice label="빈도 선호" active={value.frequencyCondition === 'preferred'} onPress={() => change({ frequencyCondition: 'preferred' })} />
          <Choice label="빈도 필수" active={value.frequencyCondition === 'required'} onPress={() => change({ frequencyCondition: 'required' })} />
        </>}
      </Row>
      <Field label="공개 지역 (선택)" placeholder="예: 성수동" value={value.region ?? ''} maxLength={30} onChangeText={(region) => change({ region: region || undefined })} />
      <Field label="소요 시간 분 (선택)" value={value.durationMinutes?.toString() ?? ''} keyboardType="number-pad"
        onChangeText={(text) => change({ durationMinutes: /^\d{1,3}$/.test(text) ? Number(text) : undefined })} />
      <Field label="선호 예산 상한 원 (선택)" value={value.budgetMax?.toString() ?? ''} keyboardType="number-pad"
        onChangeText={(text) => change({ budgetMax: /^\d{1,8}$/.test(text) ? Number(text) : undefined })} />
      {forSearch && <Field label="함께할 인원 (선택, 3~6명)" value={value.headcount?.toString() ?? ''} keyboardType="number-pad"
        onChangeText={(text) => change({ headcount: /^\d$/.test(text) ? Number(text) : undefined })} />}
      <Row style={{ flexWrap: 'wrap' }}>
        <Choice label="비슷한 활동도 가능" active={value.allowSimilar} onPress={() => change({ allowSimilar: !value.allowSimilar,
          openToCategory: value.allowSimilar ? false : value.openToCategory })} />
        {value.allowSimilar && <Choice label="같은 범주의 활동도 가능" active={value.openToCategory} onPress={() => change({ openToCategory: !value.openToCategory })} />}
      </Row>
    </>}
  </Card>;
}
