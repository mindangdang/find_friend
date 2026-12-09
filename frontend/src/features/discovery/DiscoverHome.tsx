import { Link } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Button, Choice, Empty, ErrorText, Icon, NavRow, Screen, Skeleton, T, useColors } from '@/components/ui';
import { useActivityFacts } from '@/features/activity-connections/api';
import { ActivityList } from '@/features/experience-programs/ActivityList';
import { useProgramCatalog } from '@/features/experience-programs/api';
import { useCommunityQuality } from '@/features/experience-programs/connections-api';
import { useRecruitmentList } from '@/features/recruitment/api';
import { useData } from '@/lib/api';
import { matchesThisWeekend, matchesTime, rankActivityPrograms, type ExchangePreference } from './search';

const filters = { all: '전체', today: '오늘', weekend: '이번 주말', regular: '정기 모임', beginner: '입문', peers: '또래와 함께' } as const;
type Filter = keyof typeof filters;

export default function DiscoverHome() {
  const colors = useColors();
  const self = useData('self');
  const catalog = useProgramCatalog();
  const [filter, setFilter] = useState<Filter>('all');
  const [limit, setLimit] = useState(6);
  const [exchange, setExchange] = useState<ExchangePreference>('any');
  const active = self.data?.active === true;
  const showGroups = filter === 'all' || filter === 'regular';
  const groups = useRecruitmentList(undefined, active && showGroups);
  const recruits = (groups.data?.pages.flatMap((page) => page.groups) ?? [])
    .filter((group) => filter !== 'regular' || group.frequency === 'weekly' || group.frequency === 'several_weekly');
  const region = self.data?.region ?? '';
  const available = (catalog.data ?? []).filter((program) => program.available);
  const facts = useActivityFacts(available.map(({ id }) => id));
  const quality = useCommunityQuality(available.map(({ id }) => id));
  const byId = new Map(facts.data?.map((row) => [row.id, row]));
  const ratingsById = new Map(quality.data?.map(({ id, quality }) => [id, quality.scores ? { ...quality.scores, count: quality.count } : null] as const));
  const ranked = rankActivityPrograms(available, region, self.data?.interests ?? [], byId, undefined, ratingsById, exchange);
  const selection = ranked.filter((program) => {
    const evidence = byId.get(program.id);
    if (filter === 'regular') return program.format === 'EXISTING' || program.format === 'NEW_COHORT';
    if (filter === 'beginner') return program.beginner === true;
    if (filter === 'peers') return evidence?.peerMatch;
    if (filter === 'today' || filter === 'weekend') {
      const matches = filter === 'weekend' ? matchesThisWeekend : (start: string | null) => matchesTime(start, 'today');
      return matches(program.nextStartsAt ?? program.startsAt) || Boolean(evidence?.upcoming.some((start) => matches(start)));
    }
    return true;
  });
  const pending = catalog.isPending || filter === 'peers' && facts.isLoading;
  return <Screen location={region} pageWidth={860}>
    <View style={styles.intro}>
      <T type="h2" accessibilityRole="header">이번 주엔 뭐 해볼까요?</T>
      <Link href="/discover-search" push asChild><Pressable accessibilityLabel="활동과 모임 검색">{({ pressed }) =>
        <View style={[styles.search, { backgroundColor: colors.surface, borderColor: colors.borderStrong }, pressed && { opacity: 0.72 }]}>
        <Icon name="search" size={19} />
        <T style={styles.searchText} color={colors.textSecondary}>활동, 모임, 사람 검색</T>
        <Icon name="arrow-right" size={17} color={colors.textSecondary} />
        </View>}
      </Pressable></Link>
    </View>
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filters}>
      {(Object.keys(filters) as Filter[]).map((key) =>
        <Choice compact key={key} label={filters[key]} active={key === filter} onPress={() => { setFilter(key); setLimit(6); }} />)}
    </ScrollView>
    <View style={styles.section}>
      <T type="h3" accessibilityRole="header">지금 참여할 수 있는 활동</T>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filters}>
        <Choice compact label="교류 무관" active={exchange === 'any'} onPress={() => setExchange('any')} />
        <Choice compact label="대화하며 활동" active={exchange === 'talk'} onPress={() => setExchange('talk')} />
        <Choice compact label="활동에 집중" active={exchange === 'focus'} onPress={() => setExchange('focus')} />
      </ScrollView>
      {pending && <Skeleton count={2} />}
      <ErrorText error={catalog.error ?? facts.error} retry={() => void Promise.all([catalog.refetch(), facts.refetch()])} />
      {catalog.data && !selection.length && !pending && <Empty title="이 조건에 신청할 수 있는 활동이 없어요" icon="calendar">
        {filter !== 'all' && <Button label="전체 활동 보기" variant="secondary" onPress={() => setFilter('all')} />}
        <NavRow href="/discover-search" title="조건 바꿔 검색하기" icon="search" push />
      </Empty>}
      {selection.length > 0 && <ActivityList programs={selection.slice(0, limit)} facts={byId} active={active} />}
      {selection.length > limit && <Button compact label="활동 더 보기" variant="secondary" onPress={() => setLimit(limit + 6)} />}
    </View>
    {showGroups && active && <View style={styles.section}>
      <T type="h3" accessibilityRole="header">가입할 수 있는 모임</T>
      {groups.isLoading && <Skeleton count={1} />}
      <ErrorText error={groups.error} retry={() => void groups.refetch()} />
      {recruits.length > 0 && <ActivityList groups={recruits} active />}
      {!groups.isPending && !groups.error && !recruits.length && <T type="small">이 조건에 모집 중인 모임이 없어요.</T>}
      {groups.hasNextPage && <Button compact label="모임 더 보기" variant="secondary" busy={groups.isFetchingNextPage}
        onPress={() => void groups.fetchNextPage()} />}
    </View>}
  </Screen>;
}

const styles = StyleSheet.create({
  intro: { gap: 10 },
  search: { minHeight: 48, paddingHorizontal: 13, borderWidth: 1, borderRadius: 14, flexDirection: 'row', alignItems: 'center', gap: 9 },
  searchText: { flex: 1, minWidth: 0 },
  filters: { gap: 7 },
  section: { gap: 12 },
});
