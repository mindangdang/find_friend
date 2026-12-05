import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Button, Card, ErrorText, Heading, Row, Screen, Skeleton, T } from '@/components/ui';
import { ActivityPicker, InterpretDraft } from '@/features/meeting-intents/ActivityPicker';
import { IntentConditions } from '@/features/meeting-intents/IntentConditions';
import { emptySearch, searchSchema, type IntentSearch } from '@/features/meeting-intents/contract';
import { openGroupSearch } from '@/features/recruitment/navigation';
import { recordSituation, useSituations, useSituationWrite } from '@/features/situations/api';
import type { SituationCard } from '@/features/situations/contract';
import { useApp, useData } from '@/lib/api';
import type { Self } from '@/lib/types';

export default function ActivitySearch() {
  const { selection } = useLocalSearchParams<{ selection?: string }>();
  const self = useData('self');
  return <Screen back pageWidth={720}>
    <Heading title="함께할 활동 찾기" />
    {self.data ? <Search key={self.data.id} me={self.data} selection={selection} /> :
      self.error ? <ErrorText error={self.error} retry={() => void self.refetch()} /> : <Skeleton />}
  </Screen>;
}

const cardKey = (card: SituationCard) => card.kind + ':' + card.id;

function Search({ me, selection }: { me: Self; selection?: string }) {
  const home = useSituations(me.id, me.socialMode);
  const write = useSituationWrite(me.id);
  const [selected, setSelected] = useState(selection);
  const [draft, setDraft] = useState<IntentSearch>();
  const [shortcuts, setShortcuts] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const [clear, setClear] = useState(false);
  const data = home.data;
  const card = [...(data?.representative ?? []), ...(data?.suggested ?? []), ...(data?.favorites ?? []),
    ...(data?.recent ?? []), ...(data?.frequent ?? [])].find((entry) => cardKey(entry) === selected);
  const value = draft ?? card?.search ?? emptySearch();
  const valid = searchSchema.safeParse(value).success;
  const choose = (entry: SituationCard, source: 'recent' | 'favorite' | 'frequent') => {
    setSelected(cardKey(entry)); setDraft(undefined);
    recordSituation(me.id, source, { id: entry.id, kind: entry.kind });
  };
  return <>
    {selected && home.isPending && !draft && <Skeleton />}
    {card && <Row style={{ flexWrap: 'wrap' }}>
      <T type="h3">{card.title}</T>
      <Button label={card.favorite ? '즐겨찾기 해제' : '즐겨찾기 추가'} icon="star" variant="ghost" compact busy={write.isPending}
        onPress={() => write.mutate({ action: 'favorite', target: { id: card.id, kind: card.kind }, favorite: !card.favorite })} />
    </Row>}
    <ActivityPicker uid={me.id} value={value} onChange={setDraft} searchFirst />
    <Row style={{ flexWrap: 'wrap' }}>
      <Button label="검색 조건으로 그룹 보기" icon="users" compact disabled={!valid} onPress={() => openGroupSearch(value)} />
      {me.socialMode === 'E' ? <Button label="이 활동으로 친구 찾기" icon="map" compact variant="secondary" disabled={!valid} onPress={() => {
        const searchId = useApp.getState().saveSearch(value);
        recordSituation(me.id, 'friend_search');
        router.push({ pathname: '/friends', params: { searchId } });
      }} /> : <Button label="이 활동을 만남 의사로 등록" icon="plus" compact variant="secondary" disabled={!valid} onPress={() => {
        useApp.setState({ intentDraft: value });
        router.push({ pathname: '/meeting-intent', params: { fromSearch: 'yes', title: draft ? undefined : card?.title,
          presetEvent: draft ? undefined : card?.eventId } });
      }} />}
    </Row>
    <InterpretDraft value={value} onChange={setDraft} />
    <Button label={advanced ? '세부 조건 접기' : '시간·빈도·예산 조건'} icon="sliders" variant="ghost" compact onPress={() => setAdvanced(!advanced)} />
    {advanced && <IntentConditions forSearch value={value} onChange={setDraft} />}
    {!valid && value.activities.length > 0 && <T accessibilityLiveRegion="polite">인원, 시간 및 예산 조건을 확인해 주세요.</T>}
    <Button label={shortcuts ? '최근·즐겨찾기 접기' : '최근·즐겨찾기 활동'} icon="star" variant="ghost" compact
      onPress={() => { setShortcuts(!shortcuts); setClear(false); }} />
    {shortcuts && data && <Card>
      {(['favorites', 'recent', 'frequent'] as const).map((key) => <Row key={key} style={{ flexWrap: 'wrap' }}>
        <T type="small">{{ favorites: '즐겨찾기', recent: '최근 활동', frequent: '자주 찾는 활동' }[key]}</T>
        {data[key].length ? data[key].map((entry) => <Button key={cardKey(entry)} label={entry.title} compact variant="secondary"
          onPress={() => choose(entry, key === 'favorites' ? 'favorite' : key)} />) : <T type="small">아직 없어요</T>}
      </Row>)}
      {data.recent.length > 0 && <Button label={clear ? '최근 기록 삭제 확인' : '최근 기록 삭제'} compact variant={clear ? 'danger' : 'ghost'}
        busy={write.isPending} onPress={() => clear ? write.mutate({ action: 'clear_recent' }, { onSuccess: () => setClear(false) }) : setClear(true)} />}
    </Card>}
    <ErrorText error={home.error ?? write.error} />
  </>;
}
