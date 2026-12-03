import { useState } from 'react';
import { Button, Card, Choice, ErrorText, Field, Row, Skeleton, T } from '@/components/ui';
import { useExperienceWrite } from '@/features/activities/api';
import { useGroupExperience } from './api';

const labels = {
  groups: '그룹 소식', meetings: '약속 안내', saved_events: '저장한 행사 종료', trends: '새 놀거리',
  quests: '퀘스트', followups: '만남 후 응답 요청',
};
type PreferencesData = NonNullable<ReturnType<typeof useGroupExperience<'preferences'>>['data']>;

export function ExperiencePreferences() {
  const result = useGroupExperience('preferences');
  if (result.error) return <ErrorText error={result.error} retry={() => void result.refetch()} />;
  return result.data ? <PreferencesForm key={JSON.stringify(result.data)} initial={result.data} /> : <Skeleton count={1} />;
}

function PreferencesForm({ initial }: { initial: PreferencesData }) {
  const [values, setValues] = useState(initial);
  const [start, setStart] = useState(initial.quiet_from?.toString() ?? '');
  const [end, setEnd] = useState(initial.quiet_until?.toString() ?? '');
  const write = useExperienceWrite('group_experience_write');
  const valid = (!start && !end) || (/^\d{1,2}$/.test(start) && /^\d{1,2}$/.test(end) && +start <= 23 && +end <= 23 && +start !== +end);
  return <Card><T type="h3">소식과 조용한 시간</T>
    <Row style={{ flexWrap: 'wrap' }}>{(Object.keys(labels) as (keyof typeof labels)[]).map((key) =>
      <Choice key={key} label={labels[key]} active={values[key]} onPress={() => setValues({ ...values, [key]: !values[key] })} />)}</Row>
    <Row><Field label="조용한 시간 시작 (시)" value={start} onChangeText={setStart} keyboardType="number-pad" />
      <Field label="종료 (시)" value={end} onChangeText={setEnd} keyboardType="number-pad" /></Row>
    <T type="small">서울 시간 0~23시 · 비워 두면 조용한 시간이 꺼져요.</T>
    <Button label="소식 설정 저장" variant="secondary" disabled={!valid} busy={write.isPending} onPress={() =>
      write.mutate({ action: 'preferences', body: { ...values, quiet_from: start ? Number(start) : null, quiet_until: end ? Number(end) : null } })} />
    <ErrorText error={write.error} />
  </Card>;
}
