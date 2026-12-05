import { router, useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState, type ElementRef, type ReactNode } from 'react';
import { FlatList, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Avatar } from '@/components/photos';
import { PersonCard } from '@/components/person-card';
import { Button, Choice, Empty, ErrorText, Heading, Icon, IconButton, NavRow, Row, Screen, Skeleton, T, useColors } from '@/components/ui';
import { useActivity, useExperienceFlags } from '@/features/activities/api';
import { feedback } from '@/design/theme';
import { layout } from '@/design/tokens';
import { queryClient, supabase, useApp } from '@/lib/api';
import { interests, mockMode } from '@/lib/config';
import type { Person, Self } from '@/lib/types';
import { AreaMap } from './AreaMap';
import { FriendSheet } from './FriendSheet';
import { useDiscovery } from './api';
import { useCurrentPeople } from './useCurrentPeople';
import { hasMapCoverage } from './model';
import { emptyFilters, FilterSheet } from './FilterSheet';
import { useDiscoveryPreferences } from './preferences';
import { ActivityPicker, InterpretDraft } from '@/features/meeting-intents/ActivityPicker';
import { IntentConditions } from '@/features/meeting-intents/IntentConditions';
import { emptySearch, searchSchema, type IntentSearch } from '@/features/meeting-intents/contract';
import { activityLabels } from '@/features/meeting-intents/api';
import { FriendSituations } from '@/features/situations/FriendSituations';
import { recordSituation } from '@/features/situations/api';

export function Explore({ me, mode, activity, available }: { me: Self; mode: ReactNode; activity?: string; available?: boolean }) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const [filters, setFilters] = useState(emptyFilters);
  const [showFilters, setShowFilters] = useState(false);
  const { result: preferences } = useDiscoveryPreferences();
  const { tag, minutes, sameGender, intentActivity } = filters;
  const [relationship, setRelationship] = useState<'new' | 'met'>('new');
  const [view, setView] = useState<'map' | 'list'>('map');
  const [sheet, setSheet] = useState<{ ids: string[]; name: string }>();
  const [routeUnavailable, setRouteUnavailable] = useState(false);
  const [intent, setIntent] = useState<IntentSearch>();
  const [draft, setDraft] = useState<IntentSearch>();
  const mapScroll = useRef<ElementRef<typeof ScrollView>>(null);
  const listScroll = useRef<FlatList<Person>>(null);
  const resultsY = useRef(0);
  const searchValid = !draft || searchSchema.safeParse(draft).success;
  const selected = useApp((state) => state.selected);
  const toggle = useApp((state) => state.toggle);
  const details = useActivity(activity);
  const flags = useExperienceFlags();
  const recs = useDiscovery(me.id, { relationship, tag, activity, available, minutes, sameGender, intentActivity: intent ? null : intentActivity, intent });
  const scoped = Boolean(activity || available);
  const people = useCurrentPeople(recs.data?.pages).filter((person) => intent ? Boolean(person.intents?.length) : !intentActivity || person.intent?.activity === intentActivity);
  const pendingRoutes = Boolean(recs.data?.pages[0]?.checkingRoutes);

  useFocusEffect(useCallback(() => {
    if (mockMode || relationship === 'met') return;
    let focused = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = async (remaining: number) => {
      const { data, error } = await supabase.functions.invoke('transit-refresh');
      if (!focused) return;
      setRouteUnavailable(Boolean(error || !data?.enabled));
      if (data?.updated) await queryClient.invalidateQueries({ queryKey: [me.id, 'discovery_map'] });
      if (focused && data?.enabled && data.hasMore && remaining > 1) timer = setTimeout(() => void refresh(remaining - 1), 15000);
    };
    void refresh(3);
    return () => { focused = false; if (timer) clearTimeout(timer); };
  }, [me.id, relationship]));

  const pick = (person: Person) => { feedback(); toggle(person); };
  const lightning = relationship === 'met' ? (person: Person) => {
    setSheet(undefined);
    router.push({ pathname: '/lightning-new', params: { target: person.id } });
  } : undefined;
  const applyIntent = (value?: IntentSearch) => {
    setIntent(value); setDraft(undefined); setSheet(undefined); useApp.getState().clear();
  };
  const scrollToResults = () => {
    mapScroll.current?.scrollTo({ y: resultsY.current, animated: false });
    listScroll.current?.scrollToOffset({ offset: resultsY.current, animated: false });
  };
  const showSituationResults = (search?: IntentSearch) => {
    setRelationship('new');
    setFilters(emptyFilters);
    applyIntent(search);
    if (search) recordSituation(me.id, 'friend_search');
  };
  const changeRelationship = (next: typeof relationship) => {
    if (next === relationship) return;
    setRelationship(next); setFilters(emptyFilters); applyIntent();
  };
  const dock = relationship === 'new' && selected.length > 0 ? <Row style={{ width: '100%', gap: 7, justifyContent: 'space-between', flexWrap: 'wrap' }}>
    <View style={{ flexShrink: 1, gap: 2 }}>
      <T type="small" accessibilityLiveRegion="polite" style={{ fontWeight: '800' }}>{selected.length}/5명 선택</T>
      <Row style={{ gap: 3 }}>
        {selected.map((person) => <Pressable key={person.id} accessibilityRole="button" accessibilityLabel={`${person.nickname} 선택 해제`}
          onPress={() => pick(person)} style={{ minWidth: 35, minHeight: 44, justifyContent: 'center', alignItems: 'center' }}>
          <Avatar name={person.nickname} path={person.photo} size={25} />
        </Pressable>)}
      </Row>
    </View>
    <Button label="그룹 만들기" icon="arrow-right" compact disabled={selected.length < 2} onPress={() => {
      useApp.setState({ intentSelection: intent ? { ...intent, sameGender } : undefined });
      router.push({ pathname: '/create-group', params: { activity } });
    }} />
  </Row> : undefined;
  const content = <View style={{ gap: 9, paddingBottom: 10 }}>
    <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
      {mode}
    </Row>
    {!scoped && <FriendSituations me={me} activeSearch={intent} onExplore={showSituationResults}
      onShowResults={scrollToResults} onGeneralExplore={() => { showSituationResults(); scrollToResults(); }} />}
    <View onLayout={(event) => { resultsY.current = event.nativeEvent.layout.y; }} style={{ gap: 9 }}>
      <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <Heading title={activity ? '이 활동을 같이할 친구' : available ? '만날 수 있는 친구' : relationship === 'met' ? '만났던 친구' : '가까운 동네 친구'} subtitle={details.data?.title} />
        <Button label={view === 'map' ? '목록 보기' : '지도 보기'} variant="ghost" compact icon={view === 'map' ? 'list' : 'map'}
          onPress={() => setView(view === 'map' ? 'list' : 'map')} />
      </Row>
      {!scoped && <Row style={{ flexWrap: 'wrap' }}>
        <Choice label="새로운 친구" active={relationship === 'new'} onPress={() => changeRelationship('new')} />
        <Choice label="만났던 친구" active={relationship === 'met'} onPress={() => changeRelationship('met')} />
      </Row>}
      {!scoped && relationship === 'new' && <>
        <Row style={{ flexWrap: 'wrap' }}>
          <Button label={intent ? '함께할 활동 수정' : '함께할 활동 고르기'} variant={intent ? 'secondary' : 'primary'} compact
            icon="search" onPress={() => setDraft(draft ? undefined : intent ?? emptySearch())} />
        </Row>
        {!draft && intent && <T type="small" color={colors.textSecondary}>지도와 목록에 선택한 활동과 맞는 만남 의사를 표시해요.</T>}
        {draft && <>
          <ActivityPicker uid={me.id} value={draft} onChange={setDraft} />
          <InterpretDraft value={draft} onChange={setDraft} />
          <IntentConditions value={draft} onChange={setDraft} forSearch />
          {!searchValid && draft.activities.length > 0 && <T accessibilityLiveRegion="polite" color={colors.textSecondary}>
            소요 시간은 15~480분, 인원은 3~6명, 예산은 1,000만 원 이하로 설정해 주세요.
          </T>}
          <Button label="이 활동으로 친구 찾기" disabled={!searchValid}
            onPress={() => { setFilters({ ...filters, intentActivity: null }); applyIntent(draft); recordSituation(me.id, 'friend_search'); }} />
        </>}
      </>}
      {!mockMode && relationship === 'new' && <NavRow href="/settings?section=location" title="대중교통 추천 설정" icon="map-pin" />}
      {relationship === 'met' && <NavRow href="/meeting-intent" title="만남 의사 표현" subtitle="만났던 친구에게 만날 수 있는 시간을 알려요" icon="clock" />}
      {scoped ? <Button label="전체 친구 보기" variant="ghost" icon="arrow-left"
        onPress={() => { useApp.getState().clear(); router.setParams({ activity: '', available: '' }); }} />
        : flags.data?.availability && relationship === 'new' ? <Button label="만날 수 있는 친구" variant="ghost" icon="clock"
          onPress={() => { useApp.getState().clear(); router.setParams({ available: 'yes' }); }} /> : null}
      <Row style={{ minHeight: 48, justifyContent: 'space-between' }}>
        <T type="small" color={colors.textSecondary} style={{ flex: 1 }} accessibilityLiveRegion="polite">
          {[relationship === 'new' && preferences.data ? `±${preferences.data.ageTolerance}세 · ${minutes ? Math.min(minutes, preferences.data.maxTravelMinutes) : preferences.data.maxTravelMinutes}분 이내` : '',
            sameGender ? '동성 친구' : '', interests.find((item) => item.id === tag)?.label,
            !intent && intentActivity && activityLabels[intentActivity as keyof typeof activityLabels]].filter(Boolean).join(' · ') || '기본 추천 조건'}
        </T>
        <IconButton label="추천 조건 설정" name="sliders" onPress={() => setShowFilters(true)} />
      </Row>
      {sameGender && !['여성', '남성'].includes(me.gender ?? '') && <NavRow href="/settings?section=profile" title="내 프로필에서 성별 설정" icon="user" />}
    </View>
  </View>;
  const empty = recs.isPending ? <Skeleton count={2} /> : recs.error ? <ErrorText error={recs.error} retry={() => void recs.refetch()} /> :
    <Empty title={pendingRoutes ? routeUnavailable ? '이동 시간을 아직 확인할 수 없어요' : '대중교통 이동 시간을 확인하고 있어요' : '이 조건에 맞는 친구가 없어요'}
      icon="users"><T color={colors.textSecondary}>{pendingRoutes ? '경로가 확인된 친구부터 보여 드려요.' : '추천 조건을 확인하거나 놀거리를 둘러보세요.'}</T>
      {intent ? <>
        <Button label="활동과 시간 조건 수정" variant="ghost" onPress={() => setDraft(intent)} />
        <Button label="만남 의사 초안에 담기" variant="ghost" onPress={() => {
          useApp.setState({ intentDraft: intent });
          router.push({ pathname: '/meeting-intent', params: { fromSearch: 'yes' } });
        }} />
      </>
        : <Button label="추천 조건 확인" variant="ghost" onPress={() => setShowFilters(true)} />}
      <Button label="놀거리 둘러보기" variant="ghost" onPress={() => router.push('/activities')} />
    </Empty>;
  const more = recs.hasNextPage ? <View>
    {recs.isFetchNextPageError && <ErrorText error={recs.error} />}
    <Button label="추천 친구 더 보기" icon="chevron-down" variant="ghost" onPress={() => void recs.fetchNextPage()} busy={recs.isFetchingNextPage} />
  </View> : undefined;
  const paddingBottom = Math.max(insets.bottom, 14) + layout.tabsHeight + (dock ? 140 : 25);
  const openFriends = sheet ? people.filter((person) => sheet.ids.includes(person.id)) : [];
  return <Screen location={me.region} scroll={false} dock={dock} dockAboveTabs>
    {view === 'map' ? <ScrollView ref={mapScroll} style={{ flex: 1 }} contentContainerStyle={[styles.body, { paddingBottom }]} keyboardShouldPersistTaps="handled">
      {content}
      <AreaMap people={people} selected={relationship === 'new' ? selected : []} onMarker={(friends, name) => setSheet({ ids: friends.map(({ id }) => id), name })} />
      <Row style={{ alignItems: 'flex-start' }}>
        <Icon name="shield" size={15} color={colors.textSecondary} />
        <T type="small" color={colors.textSecondary} style={{ flex: 1 }}>친구는 공개 생활권에 표시돼요. 사진 크기는 만남 의사 강도예요. 말풍선에서 스토리를 읽을 수 있어요.</T>
      </Row>
      {people.some((person) => !hasMapCoverage(person.region)) && <Button label="서울 외 생활권 친구 목록 보기" variant="ghost" onPress={() => setView('list')} />}
      {people.length === 0 && empty}
      {more}
    </ScrollView> : <FlatList ref={listScroll} data={people} keyExtractor={(person) => person.id} initialNumToRender={7} keyboardShouldPersistTaps="handled"
      style={{ width: '100%', flex: 1 }} contentContainerStyle={[styles.body, { paddingBottom }]} ListHeaderComponent={content}
      renderItem={({ item }) => {
        const checked = selected.some((person) => person.id === item.id);
        return <PersonCard person={item} selected={checked} blocked={!checked && selected.length >= 5} onToggle={pick} onLightning={lightning}
          onInspect={lightning && ((person) => setSheet({ ids: [person.id], name: person.nickname }))} />;
      }} ListEmptyComponent={empty} ListFooterComponent={more} />}
    {showFilters && <FilterSheet filters={filters} isNew={relationship === 'new'} scoped={scoped || Boolean(intent)}
      limit={preferences.data?.maxTravelMinutes} onClose={() => setShowFilters(false)} onApply={(next) => {
        setFilters(next); setShowFilters(false); setSheet(undefined); useApp.getState().clear();
      }} />}
    {sheet && openFriends.length > 0 && <FriendSheet name={sheet.name} friends={openFriends} selected={selected} onToggle={pick} onLightning={lightning} onClose={() => setSheet(undefined)} />}
  </Screen>;
}

const styles = StyleSheet.create({
  body: { width: '100%', maxWidth: layout.maxWidth + 160, alignSelf: 'center', paddingHorizontal: layout.gutter, paddingTop: 2, gap: 9 },
});
