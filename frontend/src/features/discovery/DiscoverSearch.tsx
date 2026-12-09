import AsyncStorage from '@react-native-async-storage/async-storage';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Keyboard, StyleSheet, TextInput, View } from 'react-native';
import { Button, Choice, Empty, ErrorText, Icon, IconButton, NavRow, Row, Screen, Skeleton, T, useColors } from '@/components/ui';
import { useActivityFacts } from '@/features/activity-connections/api';
import { useProgramCatalog } from '@/features/experience-programs/api';
import { budgetLabel, frequencyLabels, matchesActivityRegion, matchesActivitySlot, matchesFrequency, matchesShortSession,
  slotLabels, type ActivityFrequency, type ActivitySlot } from '@/features/experience-programs/availability';
import { experienceHref } from '@/features/experience-programs/contract';
import { ActivityList } from '@/features/experience-programs/ActivityList';
import { WishForm } from '@/features/experience-programs/ActivityDemand';
import { useIntentCatalog } from '@/features/meeting-intents/api';
import { activitySearchKey } from '@/features/meeting-intents/contract';
import { peopleHref, usePeople } from '@/features/people-discovery/api';
import { PersonCard } from '@/features/people-discovery/People';
import { useRecruitmentList } from '@/features/recruitment/api';
import { useApp, useData } from '@/lib/api';
import { observeDiscoverySearch } from '@/lib/product-observation';
import { matchesTime, rankLocalPrograms, searchIntent, situations, type When } from './search';

import { budgetValue, PlanningFilters } from './PlanningFilters';

const times = { any: '모든 시간', today: '오늘', evening: '저녁', weekend: '주말', todayEvening: '오늘 저녁' } as const;
const sections = { all: '전체', activities: '활동', groups: '모임', programs: '프로그램', venues: '시설', people: '사람' } as const;
type Section = keyof typeof sections;
const wrap = { flexWrap: 'wrap', gap: 8 } as const;

export default function DiscoverSearch() {
  const { q, max } = useLocalSearchParams<{ q?: string; max?: string }>();
  const uid = useApp((state) => state.uid);
  return <SearchResults key={uid + ':' + q + ':' + max} initial={typeof q === 'string' ? q.slice(0, 120) : ''}
    initialBudget={typeof max === 'string' && budgetValue(max) !== undefined ? max : undefined} uid={uid ?? ''} />;
}

function SearchResults({ initial, initialBudget, uid }: { initial: string; initialBudget?: string; uid: string }) {
  const self = useData('self');
  const colors = useColors();
  const historyKey = 'discovery-recent:' + uid;
  const [draft, setDraft] = useState(initial);
  const [query, setQuery] = useState(initial);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [area, setArea] = useState('');
  const [budgetInput, setBudgetInput] = useState(initialBudget);
  const [slotChoice, setSlot] = useState<ActivitySlot>();
  const [frequency, setFrequency] = useState<ActivityFrequency>('ANY');
  const [shortChoice, setShort] = useState<boolean>();
  const [chosenTime, setChosenTime] = useState<When>();
  const [section, setSection] = useState<Section>('all');
  const [recent, setRecent] = useState<string[]>([]);
  const searched = Boolean(query || area.trim() || budgetValue(budgetInput ?? '') !== undefined || chosenTime && chosenTime !== 'any'
    || slotChoice && slotChoice !== 'ANY' || frequency !== 'ANY' || shortChoice);
  useEffect(() => {
    if (uid && (initial || initialBudget !== undefined)) observeDiscoverySearch();
  }, [uid, initial, initialBudget]);
  useEffect(() => {
    if (!uid) return;
    let current = true;
    void AsyncStorage.getItem(historyKey).then((raw) => {
      const values: unknown = JSON.parse(raw ?? '[]');
      if (current && Array.isArray(values)) setRecent(values.filter((item) => typeof item === 'string').slice(0, 5));
    }).catch(() => undefined);
    return () => { current = false; };
  }, [historyKey, uid]);

  useEffect(() => {
    if (draft.trim() === query) return;
    const timer = setTimeout(() => {
      setQuery(draft.trim());
    }, draft.trim() ? 300 : 0);
    return () => clearTimeout(timer);
  }, [draft, query]);

  function submit(next: string) {
    const value = next.trim();
    setDraft(value);
    setQuery(value);
    Keyboard.dismiss();
    if (!uid || !value) return;
    observeDiscoverySearch();
    const values = [value, ...recent.filter((item) => item !== value)].slice(0, 5);
    setRecent(values);
    void AsyncStorage.setItem(historyKey, JSON.stringify(values)).catch(() => undefined);
  }

  const active = self.data?.active === true;
  const taxonomy = useIntentCatalog(active ? uid : undefined);
  const intent = searchIntent(query, taxonomy.data);
  const when = chosenTime ?? intent.when;
  const slot = slotChoice ?? (intent.slot === 'WEEKEND' && when === 'weekend' ? 'ANY' : intent.slot);
  const short = shortChoice ?? intent.short;
  const budget = budgetInput === undefined ? intent.budget : budgetValue(budgetInput);
  const planning = budget !== undefined || slot !== 'ANY' || short || frequency !== 'ANY';
  const region = area.trim();
  const searchPeople = active && !planning && searched && Boolean(intent.topic || region);
  const people = usePeople({ query: intent.topic, region, scope: 'global',
    minAge: intent.peerAge && self.data?.age ? Math.max(19, self.data.age - 3) : undefined,
    maxAge: intent.peerAge && self.data?.age ? self.data.age + 3 : undefined,
  }, searchPeople);
  const showGroups = searched && active && !planning;
  const groups = useRecruitmentList(undefined, showGroups);
  const catalog = useProgramCatalog();
  const inBudget = (price: number) => budget === undefined || price <= budget;
  const eligible = (catalog.data ?? []).filter((program) => searched && inBudget(program.price)
    && matchesActivityRegion(program.region, region) && matchesFrequency(program, frequency) && (!short || matchesShortSession(program)));
  const facts = useActivityFacts(eligible.map(({ id }) => id));
  const byId = new Map(facts.data?.map((item) => [item.id, item]));
  const matches = (values: string[]) => !intent.key || values.some((value) => activitySearchKey(value).includes(intent.key));
  const matchingPrograms = eligible.filter((program) =>
    (intent.activityIds.has(program.activity) || matches([program.title, program.partnerName ?? '']))
    && [program.nextStartsAt ?? program.startsAt, ...(short ? [] : byId.get(program.id)?.upcoming ?? [])]
      .some((date) => matchesTime(date, when) && matchesActivitySlot(date, slot)));
  const openFirst = rankLocalPrograms(matchingPrograms, self.data?.region ?? '');
  const ordered = [...openFirst, ...matchingPrograms.filter((program) => !openFirst.includes(program))];
  const activities = ordered.filter((program) => program.format === 'DROP_IN');
  const programs = ordered.filter((program) => program.format !== 'DROP_IN');
  const facilities = [...new Map(ordered.filter((event) => event.partnerKind === 'FACILITY' && event.partnerId)
    .map((event) => [event.partnerId, event] as const).reverse()).values()].reverse();
  const matchingGroups = !showGroups ? [] : (groups.data?.pages.flatMap((page) => page.groups) ?? []).filter((group) =>
    matchesActivityRegion(group.area, region) && (group.activityIds.some((id) => intent.activityIds.has(id)) || matches([group.name, ...group.activityLabels])));
  const foundPeople = planning ? [] : people.data ?? [];
  const all = section === 'all' || planning;
  const total = { people: foundPeople.length, activities: activities.length, groups: matchingGroups.length, programs: programs.length, venues: facilities.length };
  const errors = (!planning ? people.error : null) || (showGroups ? groups.error : null) || catalog.error || taxonomy.error || facts.error;
  const pending = searched && (people.isLoading || groups.isLoading || catalog.isLoading || taxonomy.isLoading || (when !== 'any' || slot !== 'ANY') && facts.isLoading);
  const noMatches = searched && !pending && !errors && !(all ? Object.values(total).some(Boolean) : total[section]);

  return <Screen header={false} tabbed={false} pageWidth={860}>
    <Row style={styles.searchBar}>
      <IconButton name="arrow-left" label="뒤로 가기" onPress={() => router.canGoBack() ? router.back() : router.replace(active ? '/' : '/experiences')} />
      <View style={[styles.inputFrame, { backgroundColor: colors.surface, borderColor: colors.borderStrong }]}>
        <Icon name="search" size={17} color={colors.textSecondary} />
        <TextInput accessibilityLabel="무엇을 찾고 있나요?" placeholder="활동, 모임, 사람 검색"
          value={draft} maxLength={120} autoFocus={!initial && initialBudget === undefined} autoCorrect={false} returnKeyType="search"
          placeholderTextColor={colors.textMuted} style={[styles.input, { color: colors.textPrimary }]}
          onChangeText={setDraft} onSubmitEditing={() => submit(draft)} />
        {draft.length > 0 && <IconButton name="x" label="검색어 지우기" onPress={() => { setDraft(''); setQuery(''); }} />}
      </View>
      {Boolean(draft.trim()) && <IconButton name="arrow-right" label="검색" onPress={() => submit(draft)} />}
    </Row>
    {!searched && <>
      {recent.length > 0 && <View style={styles.section}>
        <Row style={styles.between}>
          <T type="h3" accessibilityRole="header">최근 검색</T>
          <Button label="최근 검색 지우기" variant="ghost" compact onPress={() => {
            setRecent([]);
            void AsyncStorage.removeItem(historyKey).catch(() => undefined);
          }} />
        </Row>
        <Row style={wrap}>{recent.map((entry) => <Choice compact key={entry} label={entry} active={false} onPress={() => submit(entry)} />)}</Row>
      </View>}
      <View style={styles.section}>
        <T type="h3" accessibilityRole="header">이런 활동 어때요?</T>
        <Row style={wrap}>{situations.map(({ label, q, icon }) =>
          <Choice compact key={label} label={label} icon={icon} active={false} onPress={() => submit(q)} />)}</Row>
        <NavRow href={active ? '/activities' : '/experiences'} title="공개된 활동 둘러보기" icon="compass" push />
      </View>
    </>}
    <View style={styles.section}>
      <Row style={wrap}>
        <Choice compact label={filtersOpen ? '검색 필터 접기' : '검색 필터'} active={filtersOpen} icon="sliders"
          onPress={() => setFiltersOpen(!filtersOpen)} />
        {(Boolean(region) || planning || when !== 'any') && <T type="small" accessibilityLiveRegion="polite">
          {[region, budget === undefined ? '' : budgetLabel(budget), when === 'any' ? '' : times[when],
            slot === 'ANY' ? '' : slotLabels[slot], frequency === 'ANY' ? '' : frequencyLabels[frequency], short ? '90분 이하' : ''].filter(Boolean).join(' · ')}
        </T>}
      </Row>
      {filtersOpen && <>
        <PlanningFilters area={area} setArea={setArea} home={self.data?.region} budget={budget}
          input={budgetInput ?? (budget === undefined ? '' : String(budget))} setInput={setBudgetInput}
          slot={slot} setSlot={setSlot} frequency={frequency} setFrequency={setFrequency} short={short} setShort={setShort} />
        <Row style={wrap}>{(Object.keys(times) as When[]).filter((time) => time !== 'todayEvening' || intent.when === time)
          .map((time) => <Choice compact key={time} label={times[time]} active={when === time} onPress={() => setChosenTime(time)} />)}</Row>
      </>}
    </View>
    {searched && <>
      {!planning && <Row style={wrap}>{(Object.keys(sections) as Section[]).filter((entry) => active || !['people', 'groups'].includes(entry)).map((entry) =>
        <Choice compact key={entry} label={sections[entry]} active={section === entry} onPress={() => setSection(entry)} />)}</Row>}
      {pending && <Skeleton />}
      <ErrorText error={errors} retry={() => { void Promise.all([searchPeople ? people.refetch() : null, showGroups ? groups.refetch() : null,
        catalog.refetch(), active ? taxonomy.refetch() : null, eligible.length ? facts.refetch() : null]); }} />
      {noMatches && <Empty title="이 조건에 맞는 결과가 없어요" icon="search">
        {(when !== 'any' || slot !== 'ANY') && <Button label="다른 시간대 보기" variant="secondary"
          onPress={() => { setChosenTime('any'); setSlot('ANY'); }} />}
        {Boolean(region) && <Button label="다른 생활권도 보기" variant="secondary" onPress={() => setArea('')} />}
        {budget !== undefined && <Button label="참가비 조건 해제" variant="secondary" onPress={() => setBudgetInput('')} />}
        <NavRow href={active ? '/activities' : '/experiences'} title="공개된 활동 둘러보기" icon="compass" />
        {active && <NavRow href="/connections" title="기존 친구에게 활동 제안" icon="users" />}
        {!active && <NavRow href="/onboarding" title="가입하고 희망 활동 남기기" icon="arrow-right" />}
      </Empty>}
      {noMatches && active && <WishForm key={JSON.stringify([query, region, budget, slot, frequency])} region={region || self.data?.region || ''}
        initialBudget={budget} initialSlot={slot} initialFrequency={frequency}
        suggestedActivity={intent.activityIds.size === 1 ? [...intent.activityIds][0] : undefined} />}
      {(all || section === 'activities') && activities.length > 0 && <>
        <T type="h3" accessibilityRole="header">활동</T>
        <ActivityList programs={activities.slice(0, all && !planning ? 3 : undefined)} facts={byId} active={active} />
      </>}
      {(all || section === 'groups') && matchingGroups.length > 0 && <>
        <T type="h3" accessibilityRole="header">모임</T>
        <ActivityList groups={matchingGroups.slice(0, all ? 3 : undefined)} active={active} />
      </>}
      {(all || section === 'groups') && showGroups && groups.hasNextPage && <Button label="더 많은 모임 검색" variant="secondary"
        busy={groups.isFetchingNextPage} onPress={() => void groups.fetchNextPage()} />}
      {(all || section === 'programs') && programs.length > 0 && <>
        <T type="h3" accessibilityRole="header">프로그램</T>
        <ActivityList programs={programs.slice(0, all && !planning ? 3 : undefined)} facts={byId} active={active} />
      </>}
      {!planning && (all || section === 'venues') && facilities.length > 0 && <>
        <T type="h3" accessibilityRole="header">시설</T>
        {facilities.slice(0, all ? 3 : undefined).map((event) => <NavRow key={event.partnerId} icon="map-pin"
          href={experienceHref(event.id)} title={event.partnerName ?? event.title} subtitle={event.region + ' · ' + event.title} />)}
      </>}
      {(all || section === 'people') && foundPeople.length > 0 && <>
        <T type="h3" accessibilityRole="header">사람</T>
        {foundPeople.slice(0, all ? 3 : 30).map((person) => <PersonCard key={person.id} person={person} scope="global" />)}
        <NavRow href={{ ...peopleHref(), params: { query: intent.topic, region } }} title="사람 검색에서 자세히 보기" icon="search" />
      </>}
      {planning && <T type="small">조건은 공개 일정과 표시된 참가비에 적용돼요. 별도 비용은 활동 상세에서 확인해 주세요.</T>}
      {!planning && when !== 'any' && <T type="small">시간 조건은 일정이 공개된 활동과 프로그램에 적용돼요.</T>}
    </>}
  </Screen>;
}

const styles = StyleSheet.create({
  searchBar: { alignItems: 'center', gap: 5 },
  inputFrame: { flex: 1, minWidth: 0, minHeight: 48, borderWidth: 1, borderRadius: 14, paddingLeft: 11,
    flexDirection: 'row', alignItems: 'center', gap: 8 },
  input: { flex: 1, minWidth: 0, minHeight: 46, paddingVertical: 8, paddingRight: 6, fontSize: 16 },
  section: { gap: 9 },
  between: { justifyContent: 'space-between', flexWrap: 'wrap' },
});
