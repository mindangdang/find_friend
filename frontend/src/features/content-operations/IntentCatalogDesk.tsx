import { useState } from 'react';
import { Badge, Button, Card, Choice, Empty, ErrorText, Field, Row, Skeleton, T } from '@/components/ui';
import { useManagedCatalog, type CatalogActivity, type CatalogPreset } from './catalogApi';
import { Categories } from './CatalogFields';
import { ActivityEditor } from './CatalogActivityEditor';
import { PresetEditor } from './CatalogPresetEditor';

type Selection = { type: 'activity'; activity?: CatalogActivity } | { type: 'preset'; preset?: CatalogPreset };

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
        <Row style={{ flexWrap: 'wrap' }}><Badge>{item.active ? '활성' : '비활성'}</Badge>
          {item.situation && <Badge>{item.situation.enabled ? '상황 카드' : '상황 카드 숨김'}</Badge>}</Row>
        <T type="h3">{item.title}</T>
        <T>{item.activityIds.map((id) => activities.find((entry) => entry.id === id)?.label ?? id).join(' · ')}</T>
        <Button label={`${item.title} 편집`} variant="ghost" onPress={() => setSelection({ type: 'preset', preset: item })} />
      </Card>)}
    </>}
  </>;
}
