import { useState } from 'react';
import { Avatar } from '@/components/photos';
import { Badge, Button, Card, Choice, ErrorText, Field, Heading, Row, Screen, Skeleton, T, useColors } from '@/components/ui';
import { useData } from '@/lib/api';
import { dateLabel, parseSeoul, seoulInput } from '@/lib/format';
import type { Self } from '@/lib/types';
import { activityLabels, intentLabels, useIntent, useSaveIntent, type intentState } from './api';
import type { z } from 'zod';

const levels = [0, 1, 2, 3] as const;
const times = [
  ['now', '지금부터 2시간'], ['tonight', '오늘까지'], ['tomorrow', '내일까지'],
  ['weekend', '이번 주말까지'], ['custom', '직접 입력'],
] as const;
const scopes = [['new', '새로운 친구'], ['met', '만났던 친구'], ['all', '모두']] as const;

function Editor({ me, state }: { me: Self; state: z.infer<typeof intentState> }) {
  const colors = useColors();
  const { intent, now } = state;
  const [level, setLevel] = useState<(typeof levels)[number]>(intent?.intensity ?? 0);
  const [activity, setActivity] = useState<keyof typeof activityLabels>(intent?.activity ?? 'coffee');
  const [preset, setPreset] = useState<(typeof times)[number][0]>('now');
  const [scope, setScope] = useState<(typeof scopes)[number][0]>(me.socialMode === 'E' ? 'met' : intent?.scope ?? 'met');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState(seoulInput(new Date(Date.parse(now) + 7200000)));
  const save = useSaveIntent(me.id);
  const startsAt = start.trim() ? parseSeoul(start) : null;
  const endsAt = parseSeoul(end);
  const invalidTime = preset === 'custom' && Boolean(!endsAt || (start.trim() && !startsAt));
  return <>
    <Card>
      <T type="h3">프로필 미리보기</T>
      <Row>
        <Avatar name={me.nickname ?? '내 프로필'} path={me.photo} size={52 + level * 6} />
        <T type="h3">{me.nickname}</T>
        {level > 0 && <Badge>{activityLabels[activity]}</Badge>}
      </Row>
      <T>{level === 0 ? '만남 의사를 공개하지 않아요.' : intentLabels[level]}</T>
      {intent && <T type="caption" color={colors.textSecondary}>현재 {dateLabel(intent.endsAt)}까지 공개 중</T>}
    </Card>
    <Card>
      <T type="h3">얼마나 만나고 싶어요?</T>
      <Row style={{ flexWrap: 'wrap' }}>{levels.map((value) => <Choice key={value} label={intentLabels[value]}
        active={level === value} onPress={() => { setLevel(value); save.reset(); }} />)}</Row>
    </Card>
    {level > 0 && <>
      <Card>
        <T type="h3">하고 싶은 활동</T>
        <Row style={{ flexWrap: 'wrap' }}>{Object.entries(activityLabels).filter(([key]) => key !== 'other').map(([key, label]) =>
          <Choice key={key} label={label} active={activity === key} onPress={() => setActivity(key as keyof typeof activityLabels)} />)}</Row>
      </Card>
      <Card>
        <T type="h3">공개 시간</T>
        <Row style={{ flexWrap: 'wrap' }}>{times.map(([key, label]) => <Choice key={key} label={label} active={preset === key} onPress={() => setPreset(key)} />)}</Row>
        {preset === 'custom' && <>
          <Field label="시작 시간 (한국 시간, 비우면 지금)" placeholder="YYYY-MM-DD HH:mm" value={start} onChangeText={setStart} />
          <Field label="공개 종료 (한국 시간)" placeholder="YYYY-MM-DD HH:mm" value={end} onChangeText={setEnd} />
        </>}
        <T type="caption" color={colors.textSecondary}>시간이 지나면 프로필에서 자동으로 사라져요.</T>
      </Card>
      <Card>
        <T type="h3">공개 범위</T>
        <Row style={{ flexWrap: 'wrap' }}>{scopes.filter(([key]) => me.socialMode !== 'E' || key === 'met')
          .map(([key, label]) => <Choice key={key} label={label} active={scope === key} onPress={() => setScope(key)} />)}</Row>
        <T type="caption" color={colors.textSecondary}>현재 친구 추천 조건을 충족하는 사람에게 보여요.</T>
      </Card>
    </>}
    <Button label={level ? '만남 의사 저장' : '공개 끄기'} busy={save.isPending} disabled={level > 0 && invalidTime}
      onPress={() => save.mutate({ action: level ? 'set' : 'clear', body: level ? { intensity: level, activity, scope, preset, startsAt, endsAt } : {} })} />
    {save.isSuccess && <T accessibilityLiveRegion="polite">{level ? '만남 의사를 저장했어요.' : '만남 의사를 숨겼어요.'}</T>}
    <ErrorText error={save.error} />
  </>;
}

export function IntentScreen() {
  const self = useData<Self>('self');
  const intent = useIntent(self.data?.id);
  return <Screen back pageWidth={580}>
    <Heading title="만남 의사 표현" subtitle="만나고 싶은 활동과 시간을 알려 주세요." />
    {self.error || intent.error ? <ErrorText error={self.error || intent.error} retry={() => void (self.error ? self.refetch() : intent.refetch())} />
      : self.data && intent.data ? <Editor me={self.data} state={intent.data} /> : <Skeleton />}
  </Screen>;
}
