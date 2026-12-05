import { useState } from 'react';
import { Badge, Button, Card, Choice, Empty, ErrorText, Field, Row, Skeleton, T } from '@/components/ui';
import { useCatalogWrite, useManagedCatalog, type CatalogActivity, type CatalogAlias, type CatalogPreset, type ManagedCatalog } from './catalogApi';

type Selection = { type: 'activity'; activity?: CatalogActivity } | { type: 'preset'; preset?: CatalogPreset };
const frequencies = [
  ['once', '한 번'], ['occasionally', '가끔'], ['weekly', '매주'], ['several_weekly', '주 여러 번'], ['undecided', '날짜 미정'],
] as const;
const combinations = [['all', '모두 함께'], ['any', '하나라도']] as const;
const validId = (id: string) => /^[a-z][a-z0-9-]{1,39}$/.test(id);

export function IntentCatalogDesk() {
  const catalog = useManagedCatalog();
  const [section, setSection] = useState<'activity' | 'preset'>('activity');
  const [selection, setSelection] = useState<Selection>();
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<string>();
  const close = () => setSelection(undefined);
  if (catalog.error) return <ErrorText error={catalog.error} retry={() => void catalog.refetch()} />;
  if (!catalog.data) return <Skeleton />;
  const { categories, activities, presets } = catalog.data;
  const query = search.toLowerCase().trim();
  const activityResults = activities.filter((item) => (!category || item.category === category)
    && [item.id, item.label, ...item.aliasEntries.map((alias) => alias.label)].some((text) => text.toLowerCase().includes(query)));
  const presetResults = presets.filter((item) => [item.id, item.title].some((text) => text.toLowerCase().includes(query)));
  if (selection?.type === 'activity') return <ActivityEditor item={selection.activity} catalog={catalog.data} close={close} />;
  if (selection?.type === 'preset') return <PresetEditor item={selection.preset} catalog={catalog.data} close={close} />;
  return <>
    <Row style={{ flexWrap: 'wrap' }}>
      <Choice label="대표 활동" active={section === 'activity'} onPress={() => { setSection('activity'); setSearch(''); }} />
      <Choice label="만남 프리셋" active={section === 'preset'} onPress={() => { setSection('preset'); setSearch(''); }} />
    </Row>
    <Field label={section === 'activity' ? '활동 이름 또는 동의어 검색' : '프리셋 검색'} value={search} onChangeText={setSearch} />
    {section === 'activity' ? <>
      <Categories categories={categories} category={category} setCategory={setCategory} optional />
      <Button label="새 대표 활동" icon="plus" variant="secondary" onPress={() => setSelection({ type: 'activity' })} />
      {!activityResults.length && <Empty title="일치하는 활동이 없어요" />}
      {activityResults.map((item) => <Card key={item.id}>
        <Badge>{item.active ? '활성' : '비활성'}</Badge>
        <T type="h3">{item.label}</T>
        <T>{categories.find((entry) => entry.id === item.category)?.label} · {item.aliasEntries.length}개 동의어</T>
        <Button label={`${item.label} 편집`} variant="ghost" onPress={() => setSelection({ type: 'activity', activity: item })} />
      </Card>)}
    </> : <>
      <Button label="새 만남 프리셋" icon="plus" variant="secondary" onPress={() => setSelection({ type: 'preset' })} />
      {!presetResults.length && <Empty title="일치하는 프리셋이 없어요" />}
      {presetResults.map((item) => <Card key={item.id}>
        <Badge>{item.active ? '활성' : '비활성'}</Badge>
        <T type="h3">{item.title}</T>
        <T>{item.activityIds.map((id) => activities.find((entry) => entry.id === id)?.label ?? id).join(' · ')}</T>
        <Button label={`${item.title} 편집`} variant="ghost" onPress={() => setSelection({ type: 'preset', preset: item })} />
      </Card>)}
    </>}
  </>;
}

function Categories({ categories, category, setCategory, optional }: {
  categories: ManagedCatalog['categories']; category?: string; setCategory: (value: string) => void; optional?: boolean;
}) {
  return <Row style={{ flexWrap: 'wrap' }}>
    {optional && <Choice label="전체 분류" active={!category} onPress={() => setCategory('')} />}
    {categories.map((entry) => <Choice key={entry.id} label={entry.label} active={category === entry.id} onPress={() => setCategory(entry.id)} />)}
  </Row>;
}

function StatusChoice({ active, setActive }: { active: boolean; setActive: (value: boolean) => void }) {
  return <Row style={{ flexWrap: 'wrap' }}>
    <Choice label="활성" active={active} onPress={() => setActive(true)} />
    <Choice label="비활성" active={!active} onPress={() => setActive(false)} />
  </Row>;
}

function ActivityEditor({ item, catalog, close }: { item?: CatalogActivity; catalog: ManagedCatalog; close: () => void }) {
  const [id, setId] = useState(item?.id ?? '');
  const [label, setLabel] = useState(item?.label ?? '');
  const [category, setCategory] = useState(item?.category ?? catalog.categories[0]?.id ?? '');
  const [tags, setTags] = useState(item?.tags.join(', ') ?? '');
  const [active, setActive] = useState(item?.active ?? true);
  const [alias, setAlias] = useState<CatalogAlias | 'new'>();
  const write = useCatalogWrite();
  const savedItem = catalog.activities.find((entry) => entry.id === item?.id);
  const tagList = tags.split(',').map((value) => value.trim()).filter(Boolean);
  return <>
    <Card>
      <T type="h3">{item ? '대표 활동 편집' : '새 대표 활동'}</T>
      <Field label="활동 ID (영문 소문자, 숫자, 하이픈)" value={id} onChangeText={setId} editable={!item} autoCapitalize="none" maxLength={40} />
      <Field label="활동 이름" value={label} onChangeText={setLabel} maxLength={60} />
      <Categories categories={catalog.categories} category={category} setCategory={setCategory} />
      <Field label="태그 (쉼표로 구분)" value={tags} onChangeText={setTags} maxLength={260} />
      <StatusChoice active={active} setActive={setActive} />
      <Button label="대표 활동 저장" icon="save" busy={write.isPending}
        disabled={!validId(id) || (!item && catalog.activities.some((entry) => entry.id === id)) || !label.trim() || !tagList.length}
        onPress={() => write.mutate({ action: 'save_activity', body: { id, label, category, tags: tagList, active, createOnly: !item } }, { onSuccess: close })} />
      <Button label="편집 닫기" variant="ghost" onPress={close} />
      <ErrorText error={write.error} />
    </Card>
    {savedItem && <Card>
      <T type="h3">동의어 및 직접 입력 연결</T>
      <Button label="동의어 연결" icon="plus" variant="secondary" onPress={() => setAlias('new')} />
      {savedItem.aliasEntries.map((entry) => <Row key={entry.label} style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <T>{entry.label} · {entry.active ? entry.listed ? '검색에서 공개' : '연결만 사용' : '비활성'}</T>
        <Button label={`${entry.label} 동의어 편집`} variant="ghost" onPress={() => setAlias(entry)} />
      </Row>)}
      {alias && <AliasEditor key={alias === 'new' ? 'new' : alias.label} activity={savedItem}
        item={alias === 'new' ? undefined : alias} close={() => setAlias(undefined)} />}
    </Card>}
  </>;
}

function AliasEditor({ activity, item, close }: { activity: CatalogActivity; item?: CatalogAlias; close: () => void }) {
  const [label, setLabel] = useState(item?.label ?? '');
  const [active, setActive] = useState(item?.active ?? true);
  const [listed, setListed] = useState(item?.listed ?? false);
  const write = useCatalogWrite();
  return <>
    <Field label="활동에 연결할 표현" value={label} onChangeText={setLabel} maxLength={60} />
    <StatusChoice active={active} setActive={setActive} />
    <Row style={{ flexWrap: 'wrap' }}>
      <Choice label="연결만 사용" active={!listed} onPress={() => setListed(false)} />
      <Choice label="검색에서 공개" active={listed} onPress={() => setListed(true)} />
    </Row>
    <Button label="동의어 저장" icon="save" busy={write.isPending} disabled={!label.trim()}
      onPress={() => write.mutate({ action: 'save_alias', body: { id: activity.id, label, previousLabel: item?.label, active, listed } }, { onSuccess: close })} />
    <Button label="동의어 편집 닫기" variant="ghost" onPress={close} />
    <ErrorText error={write.error} />
  </>;
}

function PresetEditor({ item, catalog, close }: { item?: CatalogPreset; catalog: ManagedCatalog; close: () => void }) {
  const [id, setId] = useState(item?.id ?? '');
  const [title, setTitle] = useState(item?.title ?? '');
  const [activityIds, setActivityIds] = useState(item?.activityIds ?? []);
  const [frequency, setFrequency] = useState(item?.frequency);
  const [combination, setCombination] = useState(item?.combination);
  const [eventId, setEventId] = useState(item?.eventId ?? '');
  const [active, setActive] = useState(item?.active ?? true);
  const [filter, setFilter] = useState('');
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
    <Button label="만남 프리셋 저장" icon="save" busy={write.isPending} disabled={!validId(id) || (!item && catalog.presets.some((entry) => entry.id === id)) || !title.trim() || !activityIds.length}
      onPress={() => write.mutate({ action: 'save_preset', body: { id, title, activityIds, frequency, combination, eventId: eventId.trim() || undefined, active, createOnly: !item } },
        { onSuccess: close })} />
    <Button label="편집 닫기" variant="ghost" onPress={close} />
    <ErrorText error={write.error} />
  </Card>;
}
