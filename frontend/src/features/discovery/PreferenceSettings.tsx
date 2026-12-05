import { useState } from 'react';
import { Button, Card, Choice, ErrorText, Field, Heading, Row, Skeleton, T, useColors } from '@/components/ui';
import { defaultPreferences, useDiscoveryPreferences } from './preferences';

const travelPresets = [30, 60, 90, 120, 180];

export function PreferenceSettings() {
  const { result, save } = useDiscoveryPreferences();
  const colors = useColors();
  const [draft, setDraft] = useState<{ age: string; minutes: string }>();
  const active = result.data ?? defaultPreferences;
  const current = draft ?? { age: String(active.ageTolerance), minutes: String(active.maxTravelMinutes) };
  const age = Number(current.age);
  const minutes = Number(current.minutes);
  const valid = /^\d+$/.test(current.age) && age >= 0 && age <= 10
    && /^\d+$/.test(current.minutes) && minutes >= 1 && minutes <= 180;
  const dirty = age !== active.ageTolerance || minutes !== active.maxTravelMinutes;
  return <>
    <Heading title="친구 추천 조건" subtitle="새 친구와 그룹 초대에 서로의 조건을 함께 적용해요." />
    {result.isPending ? <Skeleton /> : result.error ? <ErrorText error={result.error} retry={() => void result.refetch()} /> : <Card>
      <Field label="최대 나이 차이 (0~10세)" keyboardType="number-pad" maxLength={2} value={current.age}
        onChangeText={(value) => { save.reset(); setDraft({ ...current, age: value }); }} />
      <T type="h3">최대 왕복 기준 이동 시간</T>
      <T type="small" color={colors.textSecondary}>두 방향 중 더 오래 걸리는 대중교통 시간을 사용해요.</T>
      <Row style={{ flexWrap: 'wrap' }}>
        {travelPresets.map((value) => <Choice key={value} label={`${value}분`} active={minutes === value}
          onPress={() => { save.reset(); setDraft({ ...current, minutes: String(value) }); }} />)}
      </Row>
      <Field label="분 단위로 입력 (1~180분)" keyboardType="number-pad" maxLength={3} value={current.minutes}
        onChangeText={(value) => { save.reset(); setDraft({ ...current, minutes: value }); }} />
      <Button label="추천 조건 저장" disabled={!valid || !dirty} busy={save.isPending}
        onPress={() => save.mutate({ ageTolerance: age, maxTravelMinutes: minutes }, { onSuccess: () => setDraft(undefined) })} />
      <Row style={{ flexWrap: 'wrap' }}>
        <Button label="기본값으로 초기화" variant="ghost" compact onPress={() => {
          save.reset(); setDraft({ age: String(defaultPreferences.ageTolerance), minutes: String(defaultPreferences.maxTravelMinutes) });
        }} />
        {draft && <Button label="수정 취소" variant="ghost" compact onPress={() => { save.reset(); setDraft(undefined); }} />}
      </Row>
      {save.isSuccess && <T accessibilityLiveRegion="polite">추천 조건을 저장했어요.</T>}
      <ErrorText error={save.error} />
    </Card>}
  </>;
}
