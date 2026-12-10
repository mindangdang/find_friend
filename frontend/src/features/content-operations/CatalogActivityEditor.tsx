import { useState } from 'react';
import { Button, Card, Choice, ErrorText, Field, Row, T } from '@/components/ui';
import { useCatalogWrite, type CatalogActivity, type CatalogAlias, type ManagedCatalog } from './catalogApi';
import { Categories, StatusChoice, validId } from './CatalogFields';

export function ActivityEditor({ item, catalog, close }: { item?: CatalogActivity; catalog: ManagedCatalog; close: () => void }) {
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
