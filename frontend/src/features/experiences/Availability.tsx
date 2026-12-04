import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Button, Card, Empty, ErrorText, Field, Heading, Row, Screen, Skeleton, T, useColors } from '@/components/ui';
import { useExperienceFlags, useExperienceWrite } from '@/features/activities/api';
import { useGroupExperience } from '@/features/experiences/api';
import { dateLabel, parseSeoul, seoulInput } from '@/lib/format';

const hour = 3600000;
const day = 24 * hour;

export default function Availability() {
  const { groupId } = useLocalSearchParams<{ groupId?: string }>();
  const flags = useExperienceFlags();
  const current = useGroupExperience('availability', { groupId }, Boolean(flags.data?.availability));
  if (flags.error || current.error) return <Screen back><ErrorText error={flags.error ?? current.error} /></Screen>;
  if (flags.isPending || (flags.data?.availability && current.isPending)) return <Screen back><Skeleton /></Screen>;
  if (!current.data) return <Screen back><Empty title="가능 시간을 공유할 수 없어요" /></Screen>;
  return <AvailabilityForm key={current.data.startsAt ?? 'new'} groupId={groupId} window={current.data} />;
}

function AvailabilityForm({ groupId, window }: { groupId?: string; window: NonNullable<ReturnType<typeof useGroupExperience<'availability'>>['data']> }) {
  const colors = useColors();
  const now = Date.parse(window.now);
  const [clockOffset] = useState(() => now - Date.now());
  const [start, setStart] = useState(() => seoulInput(new Date(window.startsAt ?? now + 86400000)));
  const [end, setEnd] = useState(() => seoulInput(new Date(window.endsAt ?? now + 93600000)));
  const [budget, setBudget] = useState(window.budget == null ? '' : String(window.budget));
  const write = useExperienceWrite('group_experience_write');
  const [error, setError] = useState<string>();
  function choose(preset: 'now' | 'evening' | 'tomorrow' | 'weekend') {
    const current = Date.now() + clockOffset;
    const midnight = Date.parse(`${seoulInput(new Date(current)).slice(0, 10)}T00:00:00+09:00`);
    const weekday = new Date(midnight + 9 * hour).getUTCDay();
    const today = preset === 'evening';
    const weekend = preset === 'weekend';
    const daysToSaturday = weekday === 0 ? 0 : 6 - weekday;
    const opens = preset === 'now' ? current : today ? midnight + 18 * hour :
      midnight + (weekend ? daysToSaturday : 1) * day + 10 * hour;
    const closes = preset === 'now' ? current + 2 * hour : today ? midnight + 22 * hour :
      midnight + (weekend ? daysToSaturday + (weekday === 0 ? 0 : 1) : 1) * day + 20 * hour;
    const begins = Math.max(opens, current);
    if (closes - begins < hour / 2) {
      setError(today ? '오늘 저녁 선택 시간이 지났어요. 다른 시간대를 골라 주세요.' : '이번 주말 선택 시간이 지났어요. 다른 시간대를 골라 주세요.');
      return;
    }
    setError(undefined);
    setStart(seoulInput(new Date(begins)));
    setEnd(seoulInput(new Date(closes)));
  }
  function save() {
    const startsAt = parseSeoul(start);
    const endsAt = parseSeoul(end);
    if (!startsAt || !endsAt || Date.parse(startsAt) >= Date.parse(endsAt) || (budget && !/^\d{1,7}$/.test(budget))) {
      setError('시작 시간, 종료 시간과 예산을 확인해 주세요.');
      return;
    }
    setError(undefined);
    write.mutate({ action: 'availability_set', body: { groupId, startsAt, endsAt, budget: budget ? Number(budget) : null } });
  }
  return <Screen back pageWidth={570}>
    <Heading title="만날 수 있는 시간" subtitle={groupId ? '이 그룹에서 세 명 이상이 시간을 공유하면 겹치는 시간대를 제안해요.' : '조건이 맞는 E 모드 친구의 추천 목록에 표시돼요.'} />
    {window.startsAt ? <Card><T>공유 중 · {dateLabel(window.startsAt)} ~ {dateLabel(window.endsAt)}</T>
      <Button label="가능 시간 공유 끄기" variant="ghost" onPress={() => write.mutate({ action: 'availability_clear', body: { groupId } })} busy={write.isPending} />
    </Card> : null}
    <Card><T type="small" color={colors.textSecondary}>서울 시간 · YYYY-MM-DD HH:MM</T>
      <Row style={{ flexWrap: 'wrap' }}>
        <Button label="지금부터 2시간" variant="ghost" compact onPress={() => choose('now')} />
        <Button label="오늘 저녁" variant="ghost" compact onPress={() => choose('evening')} />
        <Button label="내일" variant="ghost" compact onPress={() => choose('tomorrow')} />
        <Button label="이번 주말" variant="ghost" compact onPress={() => choose('weekend')} />
      </Row>
      <Field label="시작 시간" value={start} onChangeText={setStart} />
      <Field label="종료 시간" value={end} onChangeText={setEnd} />
      {groupId ? <Field label="1인 예산 상한 (선택, 원)" value={budget} onChangeText={setBudget} keyboardType="number-pad" /> : null}
    </Card>
    <Button label="이 시간 공유하기" icon="clock" onPress={save} busy={write.isPending} />
    <ErrorText error={error ?? write.error} />
  </Screen>;
}
