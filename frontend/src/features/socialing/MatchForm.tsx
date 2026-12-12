import { useState } from 'react';
import { Button, Card, Choice, Field, Row, T } from '@/components/ui';
import { activities, formats, purposes, seoulDays, seoulTime, seoulWindow,
  type Conditions, type MatchConsent } from './contract';

export function ActivityConditions({ value, change, districts }: {
  value: Conditions; change: (value: Conditions) => void; districts: readonly Conditions['district'][];
}) {
  const [allDistricts, setAllDistricts] = useState(false);
  return <Card>
    <T type="h3">어떤 활동을 할까요?</T>
    <Row style={{ flexWrap: 'wrap' }}>
      {(Object.keys(activities) as (keyof typeof activities)[]).map((id) =>
        <Choice key={id} label={activities[id]} active={value.activity === id}
          onPress={() => change({ ...value, activity: id })} />)}
    </Row>
    <T type="h3">만날 지역과 목적</T>
    <T type="small">공개 약속 장소가 준비된 지역을 선택할 수 있어요.</T>
    <Button label={'서울 ' + value.district + (allDistricts ? ' · 닫기' : ' · 변경')} variant="secondary"
      onPress={() => setAllDistricts(!allDistricts)} />
    {allDistricts && <Row style={{ flexWrap: 'wrap' }}>
      {districts.map((district) => <Choice key={district} label={district} active={value.district === district} onPress={() => {
        change({ ...value, district }); setAllDistricts(false);
      }} />)}
    </Row>}
    <Row style={{ flexWrap: 'wrap' }}>
      {(Object.keys(purposes) as (keyof typeof purposes)[]).map((id) =>
        <Choice key={id} label={purposes[id]} active={value.purpose === id}
          onPress={() => change({ ...value, purpose: id })} />)}
    </Row>
  </Card>;
}

function toggle<Value>(values: Value[], value: Value) {
  return values.includes(value) ? values.filter((item) => item !== value) : [...values, value];
}

export function MatchForm({ paired, now, busy, label, submit }: {
  paired: boolean; now: number; busy: boolean; label: string; submit: (value: MatchConsent) => void;
}) {
  const days = seoulDays(now);
  const [day, setDay] = useState(days[0]);
  const [windows, setWindows] = useState<MatchConsent['windows']>([]);
  const [selected, setSelected] = useState<MatchConsent['formats']>([paired ? '2+2' : '1+1+1+1']);
  const [genders, setGenders] = useState(['여성', '남성', '기타']);
  const [budget, setBudget] = useState('20000');
  const [consent, setConsent] = useState(false);
  const availableFormats: MatchConsent['formats'] = paired ? ['2+2', '2+1+1'] : ['1+1+1+1', '2+1+1'];
  return <>
    <Card>
      <T type="h3">실제로 가능한 일정</T>
      <T type="small">서울 시각 기준으로 최대 여덟 개까지 선택할 수 있어요.</T>
      <Row style={{ flexWrap: 'wrap' }}>
        {days.map((date) => <Choice key={date} active={date === day}
          label={new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', weekday: 'short' })
            .format(new Date(date + 'T12:00:00+09:00'))} onPress={() => setDay(date)} compact />)}
      </Row>
      <Row style={{ flexWrap: 'wrap' }}>
        {[9, 12, 15, 18, 20].map((hour) => {
          const slot = seoulWindow(day, hour);
          const checked = windows.some(({ start }) => start === slot.start);
          if (Date.parse(slot.start) < now + 12 * 3_600_000) return null;
          return <Choice key={hour} label={seoulTime(slot.start, false) + '–' + seoulTime(slot.end, false)}
            active={checked} onPress={() => setWindows(checked ? windows.filter(({ start }) => start !== slot.start)
              : windows.length < 8 ? [...windows, slot] : windows)} />;
        })}
      </Row>
      {windows.length > 0 && <T type="small">{windows.map(({ start }) => seoulTime(start)).join(' · ')}</T>}
    </Card>
    <Card>
      <T type="h3">허용할 그룹 구성</T>
      <Row style={{ flexWrap: 'wrap' }}>
        {availableFormats.map((value) => <Choice key={value} label={formats[value]} active={selected.includes(value)}
          onPress={() => setSelected(toggle(selected, value))} />)}
      </Row>
      <T type="h3">새로 만날 구성원</T>
      <Row style={{ flexWrap: 'wrap' }}>
        {(['여성', '남성', '기타']).map((value) => <Choice key={value} label={value} active={genders.includes(value)}
          onPress={() => setGenders(toggle(genders, value))} />)}
      </Row>
      <Field label="1인 최대 활동비 (원)" value={budget} onChangeText={setBudget} keyboardType="number-pad" maxLength={6} />
      <Choice label="그룹이 열리면 기본 정보와 인증 사진 공개에 동의해요" active={consent}
        onPress={() => setConsent(!consent)} />
      <Button label={label} busy={busy} disabled={!consent || !windows.length || !selected.length || !genders.length ||
        !/^\d+$/.test(budget) || Number(budget) > 200_000}
        onPress={() => submit({ windows, formats: selected, genders, budget: Number(budget), consent })} />
    </Card>
  </>;
}
