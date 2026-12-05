import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Button, Card, ErrorText, Heading, Icon, IconButton, Row, Skeleton, T, useColors } from '@/components/ui';
import { ActivityPicker, InterpretDraft } from '@/features/meeting-intents/ActivityPicker';
import { IntentConditions } from '@/features/meeting-intents/IntentConditions';
import { emptySearch, searchSchema, type IntentSearch } from '@/features/meeting-intents/contract';
import { useApp } from '@/lib/api';
import type { Self } from '@/lib/types';
import { recordSituation, useSituations, useSituationWrite, type TrackSource } from './api';
import { reasonLabels, type SituationCard } from './contract';

function openGroups(search?: IntentSearch, preset?: string) {
  if (!search) {
    router.push('/group-discovery');
  } else if (preset) {
    router.push({ pathname: '/group-discovery', params: { criteria: JSON.stringify(search), preset } });
  } else {
    useApp.setState({ groupSearch: search });
    router.push({ pathname: '/group-discovery', params: { fromSearch: 'yes' } });
  }
}

const keyOf = (card: SituationCard) => card.kind + ':' + card.id;

export function FriendSituations({ me, onExplore, onGeneralExplore, onShowResults, activeSearch }: {
  me: Self; onExplore?: (search: IntentSearch) => void; onGeneralExplore?: () => void; onShowResults?: () => void; activeSearch?: IntentSearch;
}) {
  const colors = useColors();
  const { width } = useWindowDimensions();
  const home = useSituations(me.id, me.socialMode);
  const write = useSituationWrite(me.id);
  const [selected, setSelected] = useState<{ card: SituationCard; source: TrackSource }>();
  const [draft, setDraft] = useState<IntentSearch>();
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const seen = useRef(new Set<string>());
  const data = home.data;
  const isHost = me.socialMode === 'E';
  const activeCards = data ? [...data.representative, ...data.suggested, ...data.favorites, ...data.recent, ...data.frequent] : [];
  const current = selected && (!isHost || selected.card.search === activeSearch)
    ? activeCards.find((card) => keyOf(card) === keyOf(selected.card))
    : undefined;
  useEffect(() => {
    for (const card of [...(data?.representative ?? []), ...(data?.suggested ?? [])]) {
      if (seen.current.has(card.id)) continue;
      seen.current.add(card.id);
      recordSituation(me.id, 'impression', { id: card.id, kind: card.kind });
    }
  }, [data?.representative, data?.suggested, me.id]);
  const saveFavorite = (card: SituationCard) => write.mutate({
    action: 'favorite', target: { id: card.id, kind: card.kind }, favorite: !card.favorite,
  });
  const select = (card: SituationCard, source: TrackSource) => {
    setSelected({ card, source });
    setDraft(undefined);
    recordSituation(me.id, source, { id: card.id, kind: card.kind });
    onExplore?.(card.search);
  };
  const openIntent = (search: IntentSearch, card?: SituationCard) => {
    useApp.setState({ intentDraft: search });
    router.push({ pathname: '/meeting-intent', params: { fromSearch: 'yes', title: card?.title, presetEvent: card?.eventId } });
  };
  const renderShortcut = (card: SituationCard, source: TrackSource) => <Button key={keyOf(card)} label={card.title}
    icon={source === 'favorite' ? 'star' : 'clock'} compact variant="secondary" onPress={() => select(card, source)} />;
  const selection = current && (isHost ? <Row style={styles.wrap}>
    <T type="small" style={styles.actionText}>{current.title}</T>
    <Button label="지도·목록 결과 보기" icon="map" compact variant="secondary" onPress={() => onShowResults?.()} />
    <Button label={current.favorite ? '즐겨찾기 해제' : '즐겨찾기 추가'} icon="star" compact variant="ghost"
      busy={write.isPending} onPress={() => saveFavorite(current)} />
  </Row> : <Card style={{ borderColor: colors.borderStrong }}>
      <Row style={{ justifyContent: 'space-between' }}>
        <View style={{ flex: 1, gap: 2 }}>
          <T type="h3" accessibilityLiveRegion="polite">{current.title}</T>
          <T type="small" color={colors.textSecondary}>{current.activityLabel}</T>
        </View>
        <IconButton name="star" label={current.favorite ? '즐겨찾기 해제' : '즐겨찾기 추가'} onPress={() => { if (!write.isPending) saveFavorite(current); }} />
      </Row>
      <Row style={styles.wrap}>
        <Button label="이 활동의 그룹 보기" icon="users" compact onPress={() => openGroups(current.search, current.kind === 'preset' ? current.id : undefined)} />
        <Button label="이 활동을 만남 의사로 등록" icon="plus" variant="secondary" compact onPress={() => openIntent(current.search, current)} />
      </Row>
    </Card>);
  return <View style={styles.section}>
    <Heading title="오늘, 누구와 무엇을 할까요?" />
    {home.isPending && <Skeleton />}
    {home.error && <ErrorText error={home.error} retry={() => void home.refetch()} />}
    {Boolean(data?.representative.length) && <View style={[styles.featured, width < 340 && { flexDirection: 'column' }]}>
      {data?.representative.map((card) => <Pressable key={card.id} accessibilityRole="button" accessibilityLabel={card.title}
        onPress={() => select(card, 'representative')}
        style={({ pressed }) => [styles.hero, { backgroundColor: colors.selection, borderColor: colors.borderStrong }, pressed && { opacity: 0.75 }]}>
        <View style={[styles.heroIcon, { backgroundColor: colors.surface }]}><Icon name={card.icon} size={22} /></View>
        <T type="h3">{card.title}</T>
        <T type="caption" color={colors.textSecondary}>{card.description ?? card.activityLabel}</T>
        <Row style={{ marginTop: 'auto', justifyContent: 'space-between' }}>
          <T type="caption" style={styles.actionText}>{isHost ? '함께할 친구 찾기' : '참여 방법 보기'}</T>
          <Icon name="arrow-right" size={15} />
        </Row>
      </Pressable>)}
    </View>}
    {selected?.source === 'representative' && selection}
    {Boolean(data?.frequent.length) && <View style={styles.list}>
      <T type="h3">자주 찾는 활동</T>
      <Row style={styles.wrap}>{data?.frequent.map((card) => renderShortcut(card, 'frequent'))}</Row>
      {selected?.source === 'frequent' && selection}
    </View>}
    {Boolean(data?.suggested.length) && <View style={styles.list}>
      <T type="h3">지금 둘러볼 활동</T>
      <Card style={{ gap: 0, paddingVertical: 2 }}>
        {data?.suggested.map((card, index) => <View key={card.id} style={[styles.suggestion,
          index > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border }]}>
          <Pressable accessibilityRole="button" accessibilityLabel={card.title} onPress={() => select(card, 'recommended')}
            style={({ pressed }) => [styles.suggestAction, pressed && { opacity: 0.68 }]}>
            <Icon name={card.icon} size={19} />
            <View style={{ flex: 1, gap: 1 }}>
              <T type="small" style={styles.actionText}>{card.title}</T>
              {card.reason && <T type="caption" color={colors.textSecondary}>{reasonLabels[card.reason]}</T>}
            </View>
            <Icon name="chevron-right" size={16} />
          </Pressable>
        </View>)}
      </Card>
      {selected?.source === 'recommended' && selection}
    </View>}
    {data && <View style={styles.list}>
      <Row style={[styles.wrap, { justifyContent: 'space-between' }]}>
        <Button label={showShortcuts ? '최근·즐겨찾기 접기' : '최근·즐겨찾기 활동'} icon="star" compact variant="ghost"
          onPress={() => { setShowShortcuts(!showShortcuts); setConfirmClear(false); }} />
        {showShortcuts && data.recent.length > 0 && <Button label={confirmClear ? '최근 기록 삭제 확인' : '최근 기록 삭제'} compact variant={confirmClear ? 'danger' : 'ghost'}
          busy={write.isPending} onPress={() => {
            if (confirmClear) write.mutate({ action: 'clear_recent' }, { onSuccess: () => setConfirmClear(false) });
            else setConfirmClear(true);
          }} />}
      </Row>
      {showShortcuts && <Card>
        <T type="h3">즐겨찾기</T>
        <Row style={styles.wrap}>{data.favorites.map((card) => renderShortcut(card, 'favorite'))}</Row>
        {data.favorites.length === 0 && <T type="small" color={colors.textSecondary}>활동을 고르고 별 버튼으로 저장해 보세요.</T>}
        <T type="h3">최근 활동</T>
        <Row style={styles.wrap}>{data.recent.map((card) => renderShortcut(card, 'recent'))}</Row>
        {(selected?.source === 'favorite' || selected?.source === 'recent') && selection}
        {data.recent.length === 0 && <T type="small" color={colors.textSecondary}>최근 찾아본 활동이 없어요.</T>}
      </Card>}
    </View>}
    <ErrorText error={write.error} />
    <Row style={styles.wrap}>
      {isHost ? <>
        <Button label="일반 친구 탐색" icon="map" compact onPress={() => { setSelected(undefined); onGeneralExplore?.(); }} />
        <Button label="받은 가입 신청 확인" icon="inbox" variant="secondary" compact onPress={() => router.push('/group-applications')} />
      </> : <>
        <Button label="모집 중인 그룹 보기" icon="users" compact onPress={() => openGroups()} />
        <Button label="내 가입 신청 확인" icon="inbox" variant="secondary" compact onPress={() => router.push('/group-applications')} />
        <Button label={draft ? '활동 검색 닫기' : '함께할 활동 고르기'} icon="search" variant="ghost" compact
          onPress={() => setDraft(draft ? undefined : current?.search ?? emptySearch())} />
      </>}
    </Row>
    {draft && <>
      <ActivityPicker uid={me.id} value={draft} onChange={setDraft} />
      <InterpretDraft value={draft} onChange={setDraft} />
      <IntentConditions forSearch value={draft} onChange={setDraft} />
      <Row style={styles.wrap}>
        <Button label="검색 조건으로 그룹 보기" disabled={!searchSchema.safeParse(draft).success} compact onPress={() => openGroups(draft)} />
        <Button label="검색 활동을 만남 의사로 등록" disabled={!searchSchema.safeParse(draft).success}
          variant="secondary" compact onPress={() => openIntent(draft)} />
      </Row>
    </>}
  </View>;
}

const styles = StyleSheet.create({
  section: { gap: 14, paddingVertical: 6 },
  list: { gap: 8 },
  wrap: { flexWrap: 'wrap' },
  featured: { flexDirection: 'row', gap: 8 },
  hero: { flex: 1, minWidth: 0, minHeight: 160, borderWidth: 1, borderRadius: 18, padding: 12, gap: 7 },
  heroIcon: { width: 36, height: 36, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  actionText: { fontWeight: '700' },
  suggestion: { minHeight: 54 },
  suggestAction: { flexDirection: 'row', alignItems: 'center', minHeight: 54, gap: 10, paddingVertical: 5 },
});
