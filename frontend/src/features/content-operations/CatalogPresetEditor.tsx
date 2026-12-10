import { useState } from 'react';
import { Button, Card, Choice, ErrorText, Field, Row, T } from '@/components/ui';
import { situationMetadata } from '@/features/situations/contract';
import { useCatalogWrite, type CatalogPreset, type ManagedCatalog } from './catalogApi';
import { StatusChoice, validId } from './CatalogFields';
import { defaultSituation, SituationFields } from './SituationFields';

const frequencies = [
  ['once', '한 번'], ['occasionally', '가끔'], ['weekly', '매주'], ['several_weekly', '주 여러 번'], ['undecided', '날짜 미정'],
] as const;
const combinations = [['all', '모두 함께'], ['any', '하나라도']] as const;

export function PresetEditor({ item, catalog, close }: { item?: CatalogPreset; catalog: ManagedCatalog; close: () => void }) {
  const [id, setId] = useState(item?.id ?? '');
  const [title, setTitle] = useState(item?.title ?? '');
  const [activityIds, setActivityIds] = useState(item?.activityIds ?? []);
  const [frequency, setFrequency] = useState(item?.frequency);
  const [combination, setCombination] = useState(item?.combination);
  const [eventId, setEventId] = useState(item?.eventId ?? '');
  const [active, setActive] = useState(item?.active ?? true);
  const [filter, setFilter] = useState('');
  const [situation, setSituation] = useState(item?.situation);
  const [advanced, setAdvanced] = useState(false);
  const validSituation = situation ? situationMetadata.safeParse(situation) : undefined;
  const write = useCatalogWrite();
  const available = catalog.activities.filter((entry) => activityIds.includes(entry.id) ||
    (entry.active && Boolean(filter.trim()) && [entry.id, entry.label].some((value) => value.includes(filter.trim()))));
  return <Card>
    <T type="h3">{item ? '만남 프리셋 편집' : '새 만남 프리셋'}</T>
    <Field label="프리셋 ID (영문 소문자, 숫자, 하이픈)" value={id} onChangeText={setId} editable={!item} autoCapitalize="none" maxLength={40} />
    <Field label="프리셋 제목" value={title} onChangeText={setTitle} maxLength={60} />
    <Field label="추가할 대표 활동 검색" value={filter} onChangeText={setFilter} />
    {Boolean(filter.trim()) && !available.length && <T>일치하는 대표 활동이 없어요.</T>}
    <Row style={{ flexWrap: 'wrap' }}>{available.map((entry) =>
      <Choice key={entry.id} label={entry.label} active={activityIds.includes(entry.id)}
        onPress={() => setActivityIds((previous) => previous.includes(entry.id) ?
          previous.filter((value) => value !== entry.id) : previous.length < 5 ? [...previous, entry.id] : previous)} />)}
    </Row>
    <T>반복 빈도</T>
    <Row style={{ flexWrap: 'wrap' }}>
      <Choice label="지정하지 않음" active={!frequency} onPress={() => setFrequency(undefined)} />
      {frequencies.map(([value, label]) => <Choice key={value} label={label} active={frequency === value} onPress={() => setFrequency(value)} />)}
    </Row>
    <T>활동 조합</T>
    <Row style={{ flexWrap: 'wrap' }}>
      <Choice label="조합 미지정" active={!combination} onPress={() => setCombination(undefined)} />
      {combinations.map(([value, label]) => <Choice key={value} label={label} active={combination === value} onPress={() => setCombination(value)} />)}
    </Row>
    <Field label="연결할 게시 행사 ID (선택)" value={eventId} onChangeText={setEventId} autoCapitalize="none" maxLength={36} />
    <StatusChoice active={active} setActive={setActive} />
    <T type="h3">친구 홈 상황 카드</T>
    <Row style={{ flexWrap: 'wrap' }}>
      <Choice label="일반 프리셋" active={!situation} onPress={() => setSituation(undefined)} />
      <Choice label="상황 카드 사용" active={Boolean(situation)} onPress={() => setSituation(situation ?? defaultSituation)} />
    </Row>
    {situation && <SituationFields value={situation} onChange={setSituation} advanced={advanced} setAdvanced={setAdvanced} />}
    <Button label="만남 프리셋 저장" icon="save" busy={write.isPending} disabled={!validId(id) || (!item && catalog.presets.some((entry) => entry.id === id)) || !title.trim() || !activityIds.length || validSituation?.success === false}
      onPress={() => write.mutate({ action: 'save_preset', body: { id, title, activityIds, frequency, combination, eventId: eventId.trim() || undefined, active, createOnly: !item, situation: validSituation?.data } },
        { onSuccess: close })} />
    <Button label="편집 닫기" variant="ghost" onPress={close} />
    <ErrorText error={write.error} />
  </Card>;
}
