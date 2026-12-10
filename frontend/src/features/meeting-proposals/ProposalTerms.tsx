import { useState } from 'react';
import { Button, Card, Choice, Field, Row, T } from '@/components/ui';
import type { Venue } from './api';

export type Terms = { startsAt: string; endsAt: string; venueId: string; budget: number };

function koreaTime(value: string) {
  const offset = new Date(new Date(value).getTime() + 9 * 60 * 60000).toISOString();
  return { date: offset.slice(0, 10), time: offset.slice(11, 16) };
}

export function ProposalTerms({ venues, initial, submit, label, busy, blocked, depositAmount, pilotDeposit }: {
  venues: Venue[]; initial?: Partial<Terms>; submit: (terms: Terms) => void;
  label: string; busy: boolean; blocked?: boolean; depositAmount: number; pilotDeposit?: boolean;
}) {
  const [defaultTime] = useState(() => koreaTime(initial?.startsAt ?? new Date(Math.ceil((Date.now() + 90 * 60000) / (30 * 60000)) * 30 * 60000).toISOString()));
  const [date, setDate] = useState(defaultTime.date);
  const [time, setTime] = useState(defaultTime.time);
  const [duration, setDuration] = useState(String(initial?.endsAt && initial.startsAt
    ? Math.round((Date.parse(initial.endsAt) - Date.parse(initial.startsAt)) / 60000) : 60));
  const [venue, setVenue] = useState(initial?.venueId ?? '');
  const [budget, setBudget] = useState(String(initial?.budget ?? 0));
  const selected = venues.find((place) => place.id === venue);
  const start = Date.parse(date + 'T' + time + ':00+09:00');
  const minutes = Number(duration);
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(date) && /^\d{2}:\d{2}$/.test(time) && Number.isFinite(start)
    && koreaTime(new Date(start).toISOString()).date === date && /^\d{2,3}$/.test(duration) && minutes >= 15 && minutes <= 480
    && /^\d{1,8}$/.test(budget) && Number(budget) <= 10000000 && Boolean(selected);
  return <Card>
    <T type="h3" accessibilityRole="header">시간, 장소와 비용</T>
    <Field label="약속 날짜 (YYYY-MM-DD)" value={date} onChangeText={setDate} maxLength={10} />
    <Field label="시작 시각 (서울, HH:MM)" value={time} onChangeText={setTime} maxLength={5} />
    <Field label="함께하는 시간 (분)" value={duration} onChangeText={setDuration} keyboardType="number-pad" maxLength={3} />
    <T type="small">공개 장소</T>
    <Row style={{ flexWrap: 'wrap' }}>{venues.map((place) => <Choice key={place.id} label={place.label}
      active={place.id === venue} onPress={() => setVenue(place.id)} />)}</Row>
    {selected && <T type="small">{selected.address}</T>}
    <Field label="1인 예상 비용 (원)" value={budget} onChangeText={setBudget} keyboardType="number-pad" maxLength={8} />
    <T type="small">{depositAmount ? `${pilotDeposit ? '보증금' : '모의 보증금'} ${depositAmount.toLocaleString('ko-KR')}원 · 최종 동의 전에 확인해요.` : '참여비와 별도로 내는 보증금은 없어요.'}</T>
    <Button label={label} icon="calendar" disabled={blocked || !valid} busy={busy} onPress={() => {
      if (valid) submit({ startsAt: new Date(start).toISOString(), endsAt: new Date(start + minutes * 60000).toISOString(),
        venueId: venue, budget: Number(budget) });
    }} />
  </Card>;
}
