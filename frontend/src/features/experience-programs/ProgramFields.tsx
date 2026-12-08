import { useState } from 'react';
import { Badge, Button, Card, Choice, ErrorText, Field, Row, T } from '@/components/ui';
import { useIntentCatalog } from '@/features/meeting-intents/api';
import { activitySearchKey } from '@/features/meeting-intents/contract';
import { useApp } from '@/lib/api';
import { useProgramCommand } from './api';

export function ActivityField({ label, value, onChange, optional }: {
  label: string; value: string; onChange: (value: string) => void; optional?: boolean;
}) {
  const uid = useApp((state) => state.uid);
  const catalog = useIntentCatalog(uid ?? undefined);
  const [search, setSearch] = useState('');
  const key = activitySearchKey(search);
  const activities = catalog.data?.activities.filter((item) =>
    [item.label, item.id, ...item.aliases].some((value) => activitySearchKey(value).includes(key))) ?? [];
  const current = catalog.data?.activities.find((item) => item.id === value);
  return <>
    <Field label={label} value={search} onChangeText={setSearch} placeholder="활동 이름으로 검색" />
    {current && <Badge tone="success">{current.label}</Badge>}
    <Row style={{ flexWrap: 'wrap' }}>
      {optional && <Choice label="전체 활동" active={!value} onPress={() => onChange('')} />}
      {activities.slice(0, 8).map((item) => <Choice key={item.id} label={item.label}
        active={value === item.id} onPress={() => onChange(item.id)} />)}
    </Row>
    {!catalog.isPending && activities.length === 0 && <T type="small">해당 이름으로 찾은 활동이 없어요.</T>}
    <ErrorText error={catalog.error} />
  </>;
}

export function WishForm({ region: initial, suggestedActivity = '' }: { region: string; suggestedActivity?: string }) {
  const [shown, setShown] = useState(false);
  const [activity, setActivity] = useState(suggestedActivity);
  const [region, setRegion] = useState(initial);
  const save = useProgramCommand();
  return <Card>
    <T type="h3" accessibilityRole="header">하고 싶은 활동이 있나요?</T>
    {shown ? <>
      <ActivityField label="희망 활동" value={activity} onChange={setActivity} />
      <Field label="희망 생활권" value={region} onChangeText={setRegion} maxLength={60} />
      <Button label="희망 활동 저장" busy={save.isPending} disabled={!activity || region.trim().length < 2}
        onPress={() => save.mutate({ action: 'wish', body: { activity, region } })} />
      {save.isSuccess && <T accessibilityLiveRegion="polite">희망 활동을 저장했어요.</T>}
      <ErrorText error={save.error} />
    </> : <Button label="희망 활동 남기기" variant="secondary" icon="plus" onPress={() => setShown(true)} />}
  </Card>;
}

/** An explicit Seoul-facing input keeps dates consistent across web and native. */
export function localSchedule(value: string) {
  const clean = value.trim().replace(' ', 'T');
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(clean)) return '';
  const parsed = new Date(clean + ':00+09:00');
  if (!Number.isFinite(parsed.valueOf())) return '';
  const local = new Date(parsed.valueOf() + 9 * 60 * 60 * 1000).toISOString().slice(0, 16);
  return clean === local ? parsed.toISOString() : '';
}
export function scheduleInput(value: string) {
  return new Date(new Date(value).valueOf() + 9 * 60 * 60 * 1000).toISOString().slice(0, 16).replace('T', ' ');
}

export function ScheduleField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return <Field label={label} value={value} onChangeText={onChange} placeholder="YYYY-MM-DD HH:mm (한국 시간)" maxLength={16} />;
}
