import { useState } from 'react';
import { Card, Choice, ErrorText, Field, Row, Skeleton, T, useColors } from '@/components/ui';
import { useLightningVenues } from './api';

export function VenuePicker({ uid, selected, initialName, onSelect }: {
  uid: string; selected: string; initialName?: string; onSelect: (id: string) => void;
}) {
  const colors = useColors();
  const [search, setSearch] = useState('');
  const venues = useLightningVenues(uid);
  const matches = venues.data?.filter(({ name, address }) => (name + ' ' + address).includes(search.trim()));
  return <Card>
    <T type="h3">공개 장소</T>
    <Field label="장소 이름 또는 주소 검색" value={search} onChangeText={setSearch} />
    {venues.isPending && <Skeleton />}
    <ErrorText error={venues.error} retry={() => void venues.refetch()} />
    {matches?.map(({ id, name, address }) => <Row key={id} style={{ flexWrap: 'wrap' }}>
      <Choice label={name} active={selected === id} onPress={() => onSelect(id)} />
      <T type="caption" color={colors.textSecondary}>{address}</T>
    </Row>)}
    {matches?.length === 0 && <T type="caption">등록된 공개 장소 중 검색 조건에 맞는 곳이 없어요.</T>}
    {Boolean(selected) && <T type="caption">선택한 장소 · {venues.data?.find((item) => item.id === selected)?.name ?? initialName}</T>}
  </Card>;
}
