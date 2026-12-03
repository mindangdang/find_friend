import { router, useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { FlatList, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Avatar } from '@/components/photos';
import { PersonCard } from '@/components/person-card';
import { Button, Choice, Empty, ErrorText, Heading, Icon, Row, Screen, Skeleton, T, useColors } from '@/components/ui';
import { useActivity, useExperienceFlags } from '@/features/activities/api';
import { feedback } from '@/design/theme';
import { layout } from '@/design/tokens';
import { queryClient, supabase, useApp } from '@/lib/api';
import { interests, mockMode } from '@/lib/config';
import type { Person, Self } from '@/lib/types';
import { AreaMap } from './AreaMap';
import { FriendSheet } from './FriendSheet';
import { useDiscovery } from './api';
import { filterPeople, hasMapCoverage, timeFilters } from './model';

export function Explore({ me, mode, activity, available }: { me: Self; mode: ReactNode; activity?: string; available?: boolean }) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const [tag, setTag] = useState<string | null>(null);
  const [minutes, setMinutes] = useState(0);
  const [view, setView] = useState<'map' | 'list'>('map');
  const [sheet, setSheet] = useState<{ ids: string[]; name: string }>();
  const [routeUnavailable, setRouteUnavailable] = useState(false);
  const selected = useApp((state) => state.selected);
  const toggle = useApp((state) => state.toggle);
  const details = useActivity(activity);
  const flags = useExperienceFlags();
  const recs = useDiscovery(me.id, tag, activity, available);
  const scoped = Boolean(activity || available);
  const all = useMemo(() => [...new Map(recs.data?.pages.flatMap((page) => page.people).map((person) => [person.id, person])).values()], [recs.data]);
  const people = useMemo(() => filterPeople(all, minutes), [all, minutes]);
  const pendingRoutes = Boolean(recs.data?.pages[0]?.checkingRoutes);

  useFocusEffect(useCallback(() => {
    if (mockMode) return;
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
  }, [me.id]));

  const pick = (person: Person) => { feedback(); toggle(person); };
  const dock = selected.length > 0 ? <Row style={{ width: '100%', gap: 7, justifyContent: 'space-between', flexWrap: 'wrap' }}>
    <View style={{ flexShrink: 1, gap: 2 }}>
      <T type="small" accessibilityLiveRegion="polite" style={{ fontWeight: '800' }}>{selected.length}/5명 선택</T>
      <Row style={{ gap: 3 }}>
        {selected.map((person) => <Pressable key={person.id} accessibilityRole="button" accessibilityLabel={`${person.nickname} 선택 해제`}
          onPress={() => pick(person)} style={{ minWidth: 35, minHeight: 44, justifyContent: 'center', alignItems: 'center' }}>
          <Avatar name={person.nickname} path={person.photo} size={25} />
        </Pressable>)}
      </Row>
    </View>
    <Button label="그룹 만들기" icon="arrow-right" compact disabled={selected.length < 2} onPress={() => router.push({ pathname: '/create-group', params: { activity } })} />
  </Row> : undefined;
  const content = <View style={{ gap: 9, paddingBottom: 10 }}>
    <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
      {mode}
      <Button label={view === 'map' ? '목록 보기' : '지도 보기'} variant="ghost" compact icon={view === 'map' ? 'list' : 'map'}
        onPress={() => setView(view === 'map' ? 'list' : 'map')} />
    </Row>
    <Heading title={activity ? '이 활동을 같이할 친구' : available ? '만날 수 있는 친구' : '가까운 동네 친구'} subtitle={details.data?.title} />
    {scoped ? <Button label="전체 친구 보기" variant="ghost" icon="arrow-left"
      onPress={() => { useApp.getState().clear(); router.setParams({ activity: '', available: '' }); }} />
      : flags.data?.availability ? <Button label="만날 수 있는 친구" variant="ghost" icon="clock"
        onPress={() => { useApp.getState().clear(); router.setParams({ available: 'yes' }); }} /> : null}
    <ScrollView horizontal showsHorizontalScrollIndicator={false} accessibilityLabel="대중교통 이동 시간" contentContainerStyle={styles.filters}>
      {timeFilters.map((item) => <Choice key={item.value} label={item.label} active={minutes === item.value} onPress={() => setMinutes(item.value)} />)}
    </ScrollView>
    {!scoped && <ScrollView horizontal showsHorizontalScrollIndicator={false} accessibilityLabel="관심사" contentContainerStyle={styles.filters}>
      <Choice label="모든 관심사" active={tag === null} onPress={() => setTag(null)} />
      {interests.map((interest) => <Choice key={interest.id} label={interest.label} active={tag === interest.id} onPress={() => setTag(interest.id)} />)}
    </ScrollView>}
  </View>;
  const empty = recs.isPending ? <Skeleton count={2} /> : recs.error ? <ErrorText error={recs.error} retry={() => void recs.refetch()} /> :
    <Empty title={pendingRoutes ? routeUnavailable ? '이동 시간을 아직 확인할 수 없어요' : '대중교통 이동 시간을 확인하고 있어요' : '이 조건에 맞는 친구가 없어요'}
      icon="users"><T color={colors.textSecondary}>{pendingRoutes ? '경로가 확인된 친구부터 보여 드려요.' : '이동 시간이나 관심사 조건을 바꿔 보세요.'}</T></Empty>;
  const more = recs.hasNextPage ? <View>
    {recs.isFetchNextPageError && <ErrorText error={recs.error} />}
    <Button label="추천 친구 더 보기" icon="chevron-down" variant="ghost" onPress={() => void recs.fetchNextPage()} busy={recs.isFetchingNextPage} />
  </View> : undefined;
  const paddingBottom = Math.max(insets.bottom, 14) + layout.tabsHeight + (dock ? 140 : 25);
  const openFriends = sheet ? people.filter((person) => sheet.ids.includes(person.id)) : [];
  return <Screen location={me.region} scroll={false} dock={dock} dockAboveTabs>
    {view === 'map' ? <ScrollView style={{ flex: 1 }} contentContainerStyle={[styles.body, { paddingBottom }]} keyboardShouldPersistTaps="handled">
      {content}
      <AreaMap people={people} selected={selected} onMarker={(friends, name) => setSheet({ ids: friends.map(({ id }) => id), name })} />
      <Row style={{ alignItems: 'flex-start' }}>
        <Icon name="shield" size={15} color={colors.textSecondary} />
        <T type="small" color={colors.textSecondary} style={{ flex: 1 }}>친구 위치는 개인정보 보호를 위해 대략적인 생활권으로 표시돼요.</T>
      </Row>
      {people.some((person) => !hasMapCoverage(person.region)) && <Button label="서울 외 생활권 친구 목록 보기" variant="ghost" onPress={() => setView('list')} />}
      {people.length === 0 && empty}
      {more}
    </ScrollView> : <FlatList data={people} keyExtractor={(person) => person.id} initialNumToRender={7} keyboardShouldPersistTaps="handled"
      style={{ width: '100%', flex: 1 }} contentContainerStyle={[styles.body, { paddingBottom }]} ListHeaderComponent={content}
      renderItem={({ item }) => {
        const checked = selected.some((person) => person.id === item.id);
        return <PersonCard person={item} selected={checked} blocked={!checked && selected.length >= 5} onToggle={pick} />;
      }} ListEmptyComponent={empty} ListFooterComponent={more} />}
    {sheet && openFriends.length > 0 && <FriendSheet name={sheet.name} friends={openFriends} selected={selected} onToggle={pick} onClose={() => setSheet(undefined)} />}
  </Screen>;
}

const styles = StyleSheet.create({
  body: { width: '100%', maxWidth: layout.maxWidth + 160, alignSelf: 'center', paddingHorizontal: layout.gutter, paddingTop: 2, gap: 9 },
  filters: { gap: 6, alignItems: 'center' },
});
