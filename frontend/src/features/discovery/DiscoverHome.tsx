import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button, Card, Choice, Empty, ErrorText, Heading, NavRow, Row, Screen, Skeleton, T, useColors } from '@/components/ui';
import { useActivityFacts } from '@/features/activity-connections/api';
import { getLocalAiOrigin } from '@/features/ai/config';
import { useMyPrograms, useProgramCatalog } from '@/features/experience-programs/api';
import { experienceHref, memberLabel } from '@/features/experience-programs/contract';
import { ProgramRow } from '@/features/experience-programs/ProgramCard';
import { FriendSituations } from '@/features/situations/FriendSituations';
import { useApp, useData } from '@/lib/api';
import { matchesThisWeekend, matchesTime, rankActivityPrograms, situations } from './search';

const filters = { all: '전체', today: '오늘', weekend: '이번 주말', regular: '정기 활동', peers: '또래와 함께' } as const;
type Filter = keyof typeof filters;

export default function DiscoverHome() {
  const colors = useColors();
  const self = useData('self');
  const uid = useApp((state) => state.uid);
  const catalog = useProgramCatalog();
  const entries = useMyPrograms(Boolean(uid && self.data?.active));
  const [filter, setFilter] = useState<Filter>('all');
  const [localNews, setLocalNews] = useState(false);
  const region = self.data?.region ?? '';
  const available = (catalog.data ?? []).filter((program) => program.available);
  const facts = useActivityFacts(available.map(({ id }) => id));
  const byId = new Map(facts.data?.map((row) => [row.id, row]));
  const ranked = rankActivityPrograms(available, region, self.data?.interests ?? [], byId);
  const regular = ranked.filter((program) => ['EXISTING', 'NEW_COHORT'].includes(program.format));
  const selection = ranked.filter((program) => {
    const evidence = byId.get(program.id);
    if (filter === 'regular') return regular.includes(program);
    if (filter === 'peers') return evidence?.peerMatch;
    if (filter === 'today' || filter === 'weekend') {
      const matches = filter === 'weekend' ? matchesThisWeekend : (start: string | null) => matchesTime(start, 'today');
      return matches(program.nextStartsAt ?? program.startsAt) || Boolean(evidence?.upcoming.some((start) => matches(start)));
    }
    return true;
  });
  const followup = entries.data?.find((program) => ['OFFERED', 'WAITING_TERMS'].includes(program.membershipState));
  return <Screen location={region} pageWidth={860}>
    <View style={[styles.intro, { backgroundColor: colors.surfaceSubtle, borderColor: colors.border }]}>
      <T type="hero" accessibilityRole="header" style={styles.title}>이번 주엔 뭐 해볼까요?</T>
      <NavRow href="/discover-search" title="활동과 모임 검색" subtitle="강아지 산책, 성인 태권도, 카공" icon="search" />
    </View>
    <Row style={styles.wrap}>{(Object.keys(filters) as Filter[]).map((key) =>
      <Choice key={key} label={filters[key]} active={key === filter} onPress={() => setFilter(key)} />)}</Row>
    <Heading title={filter === 'all' ? '지금 참여할 수 있는 활동' : filters[filter]} />
    {(catalog.isPending || filter === 'peers' && facts.isPending && available.length > 0) && <Skeleton count={2} />}
    <ErrorText error={catalog.error ?? facts.error} retry={() => void Promise.all([catalog.refetch(), facts.refetch()])} />
    {catalog.data && !selection.length && (filter !== 'peers' || !facts.isPending || !available.length) &&
      <Empty title="이 조건에 신청할 수 있는 일정이 없어요" icon="calendar">
        {filter !== 'all' && <Button label="다른 일정 보기" variant="secondary" onPress={() => setFilter('all')} />}
        <NavRow href="/discover-search" title="조건 바꿔 검색하기" icon="search" />
      </Empty>}
    <View style={styles.wrap}>{selection.slice(0, 6).map((program) => <View key={program.id} style={styles.tile}>
      <ProgramRow program={program} facts={byId.get(program.id)} />
    </View>)}</View>
    <NavRow href="/activities" title="모든 활동 보기" icon="compass" />
    {filter === 'all' && regular.length > 0 && <Card>
      <Heading title="정기적으로 다시 만나요" />
      {regular.slice(0, 3).map((program) => <NavRow key={program.id} href={experienceHref(program.id)}
        title={program.title} subtitle={program.region + ' · ' + (byId.get(program.id)?.upcoming.length ?? 0) + '개 예정 일정'} icon="repeat" />)}
    </Card>}
    {followup && <Card>
      <Heading title="확인할 후속 활동" />
      <NavRow href={experienceHref(followup.id)} title={followup.title} subtitle={memberLabel[followup.membershipState]} icon="calendar" />
    </Card>}
    <Heading title="이런 활동 어때요?" />
    <View style={styles.wrap}>{situations.map(({ label, q, icon }) => <View key={label} style={styles.shortcut}>
      <NavRow href={{ pathname: '/discover-search', params: { q } }} title={label} icon={icon} />
    </View>)}</View>
    {getLocalAiOrigin() ? <NavRow href="/ai" title="AI에게 활동 추천 받기" icon="message-circle" /> : null}
    <Button label={localNews ? '동네 소식 접기' : '동네 소식과 지도'} variant="ghost" icon="map" onPress={() => setLocalNews(!localNews)} />
    {localNews && self.data && <Card>
      <FriendSituations me={self.data} />
      <NavRow href="/friends" title="가까운 친구 지도 열기" icon="map" />
      <NavRow href="/story" title="스토리 올리기" icon="message-circle" />
      <NavRow href="/people-and-activities" title="활동과 스토리에서 사람 만나기" icon="compass" />
    </Card>}
  </Screen>;
}

const styles = StyleSheet.create({
  intro: { gap: 13, padding: 18, borderWidth: 1, borderRadius: 22 },
  title: { fontSize: 28, lineHeight: 36, letterSpacing: -1 },
  shortcut: { flexBasis: '46%', flexGrow: 1 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  tile: { flexBasis: 235, flexGrow: 1, minWidth: 0 },
});
