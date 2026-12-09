import { useState } from 'react';
import { Button, Choice, Row, T } from '@/components/ui';
import { sessionTime } from '@/features/experience-programs/contract';
import { isCandidate, seoulDay, seoulParts, seoulTime, upcomingWeekend } from './activity-planning';

const hours = Array.from({ length: 24 }, (_, hour) => hour);
const minutes = Array.from({ length: 12 }, (_, index) => index * 5);

export function ActivityDatePicker({ value, now, onChange }: { value: string; now: number; onChange: (value: string) => void }) {
  const selected = seoulParts(value);
  const selectedOffset = Math.round((Date.parse(selected.day) - Date.parse(seoulDay(now))) / 86_400_000);
  const [week, setWeek] = useState(Math.max(0, Math.min(8, Math.floor(selectedOffset / 7))));
  const [expanded, setExpanded] = useState(false);
  const [showHours, setShowHours] = useState(false);
  const dayValues = Array.from({ length: Math.min(7, 61 - week * 7) }, (_, index) => seoulDay(now, week * 7 + index));
  const shortcuts = [
    { label: '오늘 저녁', value: seoulTime(seoulDay(now), 19) },
    { label: '내일', value: seoulTime(seoulDay(now, 1), 19) },
    { label: '주말', value: seoulTime(upcomingWeekend(now), 14) },
  ];
  const formatDay = (day: string) => new Intl.DateTimeFormat('ko-KR', {
    month: 'numeric', day: 'numeric', weekday: 'short', timeZone: 'Asia/Seoul',
  }).format(new Date(day));
  const firstMinute = (day: string, hour: number) => minutes.find((minute) => isCandidate(seoulTime(day, hour, minute), now));
  const pick = (next: string) => {
    if (!isCandidate(next, now)) return;
    onChange(next);
    setWeek(Math.max(0, Math.min(8, Math.floor((Date.parse(seoulParts(next).day) - Date.parse(seoulDay(now))) / (7 * 86_400_000)))));
  };
  return <>
    <T accessibilityLiveRegion="polite">{sessionTime(value)} · 서울 시각</T>
    <Row style={{ flexWrap: 'wrap' }}>
      {shortcuts.filter((option) => isCandidate(option.value, now)).map((option) => <Choice compact key={option.label}
        label={option.label} active={Date.parse(value) === Date.parse(option.value)} onPress={() => pick(option.value)} />)}
      <Button label={expanded ? '날짜·시간 접기' : '날짜·시간 직접 선택'} compact variant="secondary" onPress={() => setExpanded(!expanded)} />
    </Row>
    {expanded && <>
      <Row style={{ flexWrap: 'wrap' }}>
        <Button label="이전 주" compact variant="ghost" disabled={week === 0} onPress={() => setWeek(week - 1)} />
        <T>{formatDay(dayValues[0])} ~ {formatDay(dayValues.at(-1)!)}</T>
        <Button label="다음 주" compact variant="ghost" disabled={week === 8} onPress={() => setWeek(week + 1)} />
      </Row>
      <Row style={{ flexWrap: 'wrap' }}>
        {dayValues.map((day) => <Choice compact key={day} label={formatDay(day)} active={day === selected.day} onPress={() => {
          const sameTime = seoulTime(day, selected.hour, selected.minute);
          const hour = hours.find((item) => firstMinute(day, item) != null);
          if (isCandidate(sameTime, now)) pick(sameTime);
          else if (hour != null) pick(seoulTime(day, hour, firstMinute(day, hour)));
        }} />)}
      </Row>
      <T type="small">시 · 분 선택</T>
      <Row style={{ flexWrap: 'wrap' }}>
        {hours.filter((hour) => (showHours || [9, 10, 12, 14, 16, 18, 19, 20, selected.hour].includes(hour)) &&
          firstMinute(selected.day, hour) != null)
          .map((hour) => <Choice compact key={hour} label={hour + '시'} active={hour === selected.hour}
            onPress={() => {
              const current = seoulTime(selected.day, hour, selected.minute);
              pick(isCandidate(current, now) ? current : seoulTime(selected.day, hour, firstMinute(selected.day, hour)));
            }} />)}
        <Button label={showHours ? '주요 시간 보기' : '모든 시간 보기'} compact variant="ghost" onPress={() => setShowHours(!showHours)} />
      </Row>
      <Row style={{ flexWrap: 'wrap' }}>
        {minutes.filter((minute) => isCandidate(seoulTime(selected.day, selected.hour, minute), now))
          .map((minute) => <Choice compact key={minute} label={String(minute).padStart(2, '0') + '분'} active={minute === selected.minute}
            onPress={() => pick(seoulTime(selected.day, selected.hour, minute))} />)}
      </Row>
    </>}
  </>;
}
