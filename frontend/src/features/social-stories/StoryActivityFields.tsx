import { useState } from 'react';
import { Button, Choice, ErrorText, Field, Row, Skeleton, T } from '@/components/ui';
import { useIntentCatalog } from '@/features/meeting-intents/api';
import { matchingActivities, purposeLabels } from '@/features/meeting-intents/contract';

export type StoryActivityDraft = {
  activity?: string; purpose?: string; available?: string; duration?: string; budget?: string; acceptsProposals?: boolean;
};

export function StoryActivityFields({ uid, value, structured, onChange }: {
  uid: string; value: StoryActivityDraft; structured: boolean; onChange: (patch: StoryActivityDraft) => void;
}) {
  const catalog = useIntentCatalog(uid);
  const [input, setInput] = useState('');
  const [expanded, setExpanded] = useState(structured);
  const [limit, setLimit] = useState(8);
  const selected = catalog.data?.activities.find((activity) => activity.id === value.activity);
  const matches = catalog.data && expanded ? matchingActivities(catalog.data, input) : [];
  return <>
    {!structured && <Button label={expanded ? '활동 선택 접기' : '활동 태그 선택'} variant="ghost" compact
      icon="tag" onPress={() => setExpanded(!expanded)} />}
    {value.activity && <Choice label={`${selected?.label ?? value.activity} 빼기`} active icon="x"
      onPress={() => onChange({ activity: undefined, acceptsProposals: false })} />}
    {expanded && <>
      <Field label="함께할 활동 검색" maxLength={45} value={input}
        onChangeText={(text) => { setInput(text); setLimit(8); }} placeholder="예를 들어 러닝, 카공" />
      {catalog.isPending && <Skeleton count={1} />}
      <ErrorText error={catalog.error} retry={() => void catalog.refetch()} />
      <Row style={{ flexWrap: 'wrap' }}>{matches.slice(0, limit).map((activity) => (
        <Choice key={activity.id} label={activity.label} active={value.activity === activity.id}
          onPress={() => { onChange({ activity: activity.id }); setInput(''); if (!structured) setExpanded(false); }} />
      ))}</Row>
      {matches.length > limit && <Button label="활동 더 보기" compact variant="ghost" onPress={() => setLimit(limit + 12)} />}
      {catalog.data && !matches.length && <T>검색에 맞는 활동이 없어요.</T>}
    </>}
    {structured && <>
      <Field label="만날 시간 (한국 시간, YYYY-MM-DD HH:mm)" value={value.available ?? ''}
        placeholder="2027-01-08 18:30" maxLength={16} onChangeText={(available) => onChange({ available })} />
      <Field label="소요 시간 (분, 선택)" value={value.duration ?? ''} keyboardType="number-pad" maxLength={3}
        onChangeText={(duration) => onChange({ duration })} />
      <Field label="1인 최대 예산 (원, 선택)" value={value.budget ?? ''} keyboardType="number-pad" maxLength={8}
        onChangeText={(budget) => onChange({ budget })} />
      <T type="small">만남 목적</T>
      <Row style={{ flexWrap: 'wrap' }}>{Object.entries(purposeLabels).map(([key, label]) => (
        <Choice key={key} label={label} active={(value.purpose ?? 'hobby') === key} onPress={() => onChange({ purpose: key })} />
      ))}</Row>
    </>}
    {value.activity && <Choice label="이 활동 제안 받기" active={Boolean(value.acceptsProposals)}
      onPress={() => onChange({ acceptsProposals: !value.acceptsProposals })} />}
  </>;
}
