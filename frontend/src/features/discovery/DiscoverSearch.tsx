import AsyncStorage from '@react-native-async-storage/async-storage';
import { useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Button, Card, Choice, Empty, ErrorText, Field, Heading, NavRow, Row, Screen, Skeleton, T } from '@/components/ui';
import { useActivityFacts } from '@/features/activity-connections/api';
import { useProgramCatalog } from '@/features/experience-programs/api';
import { experienceHref } from '@/features/experience-programs/contract';
import { ProgramRow } from '@/features/experience-programs/ProgramCard';
import { WishForm } from '@/features/experience-programs/ProgramFields';
import { useIntentCatalog } from '@/features/meeting-intents/api';
import { activitySearchKey } from '@/features/meeting-intents/contract';
import { peopleHref, usePeople } from '@/features/people-discovery/api';
import { PersonCard } from '@/features/people-discovery/People';
import { useRecruitmentList } from '@/features/recruitment/api';
import { useApp, useData } from '@/lib/api';
import { observeDiscoverySearch } from '@/lib/product-observation';
import { matchesTime, rankLocalPrograms, searchIntent, type When } from './search';

const times = { any: '모든 시간', today: '오늘', evening: '저녁', weekend: '주말', todayEvening: '오늘 저녁' } as const;
const sections = { all: '전체', activities: '활동', groups: '모임', programs: '프로그램', venues: '시설', people: '사람' } as const;
type Section = keyof typeof sections;
const wrap = { flexWrap: 'wrap', gap: 8 } as const;

export default function DiscoverSearch() {
  const { q } = useLocalSearchParams<{ q?: string }>();
  const uid = useApp((state) => state.uid);
  return <SearchResults key={uid + ':' + q} initial={typeof q === 'string' ? q.slice(0, 120) : ''} uid={uid ?? ''} />;
}

function SearchResults({ initial, uid }: { initial: string; uid: string }) {
  const self = useData('self');
  const historyKey = 'discovery-recent:' + uid;
  const [draft, setDraft] = useState(initial);
  const [query, setQuery] = useState(initial);
  const [searched, setSearched] = useState(Boolean(initial));
  const [area, setArea] = useState('');
  const [budget, setBudget] = useState<number>();
  const [chosenTime, setChosenTime] = useState<When>();
  const [section, setSection] = useState<Section>('all');
  const [recent, setRecent] = useState<string[]>([]);
  useEffect(() => {
    if (uid && initial) observeDiscoverySearch();
  }, [uid, initial]);
  useEffect(() => {
    if (!uid) return;
    let current = true;
    void AsyncStorage.getItem(historyKey).then((raw) => {
      const values: unknown = JSON.parse(raw ?? '[]');
      if (current && Array.isArray(values)) setRecent(values.filter((item) => typeof item === 'string').slice(0, 5));
    }).catch(() => undefined);
    return () => { current = false; };
  }, [historyKey, uid]);

  function submit(next: string) {
    const value = next.trim();
    setDraft(value);
    setQuery(value);
    setSearched(true);
    setChosenTime(undefined);
    if (!uid || !value) return;
    observeDiscoverySearch();
    const values = [value, ...recent.filter((item) => item !== value)].slice(0, 5);
    setRecent(values);
    void AsyncStorage.setItem(historyKey, JSON.stringify(values)).catch(() => undefined);
  }

  const taxonomy = useIntentCatalog(uid || undefined);
  const intent = searchIntent(query, taxonomy.data);
  const when = chosenTime ?? intent.when;
  const region = area.trim();
  const people = usePeople({ query: intent.topic, region, scope: 'global',
    minAge: intent.peerAge && self.data?.age ? Math.max(19, self.data.age - 3) : undefined,
    maxAge: intent.peerAge && self.data?.age ? self.data.age + 3 : undefined,
  }, searched && Boolean(intent.topic || region));
  const groups = useRecruitmentList(undefined, searched);
  const catalog = useProgramCatalog();
  const inBudget = (price: number) => budget === undefined || price <= budget;
  const facts = useActivityFacts((catalog.data ?? []).filter((program) => searched && inBudget(program.price)).map(({ id }) => id));
  const byId = new Map(facts.data?.map((item) => [item.id, item]));
  const at = (candidate: string | null) => !region || activitySearchKey(candidate ?? '') === activitySearchKey(region);
  const matches = (values: string[]) => !intent.key || values.some((value) => activitySearchKey(value).includes(intent.key));
  const matchingPrograms = (catalog.data ?? []).filter((program) =>
    inBudget(program.price) && at(program.region) && (intent.activityIds.has(program.activity) || matches([program.title, program.partnerName ?? ''])) &&
    (matchesTime(program.nextStartsAt ?? program.startsAt, when) ||
      byId.get(program.id)?.upcoming.some((start) => matchesTime(start, when))));
  const openFirst = rankLocalPrograms(matchingPrograms, self.data?.region ?? '');
  const ordered = [...openFirst, ...matchingPrograms.filter((program) => !openFirst.includes(program))];
  const activities = ordered.filter((program) => program.format === 'DROP_IN');
  const programs = ordered.filter((program) => program.format !== 'DROP_IN');
  const facilities = [...new Map(ordered.filter((event) => event.partnerKind === 'FACILITY' && event.partnerId)
    .map((event) => [event.partnerId, event] as const).reverse()).values()].reverse();
  const matchingGroups = (groups.data?.pages.flatMap((page) => page.groups) ?? []).filter((group) =>
    at(group.area) && (group.activityIds.some((id) => intent.activityIds.has(id)) || matches([group.name, ...group.activityLabels])));
  const foundPeople = people.data ?? [];
  const all = section === 'all';
  const total = { people: foundPeople.length, activities: activities.length, groups: matchingGroups.length, programs: programs.length, venues: facilities.length };
  const errors = people.error || groups.error || catalog.error || taxonomy.error;
  const pending = searched && (people.isLoading || groups.isLoading || catalog.isLoading || taxonomy.isLoading);
  const noMatches = searched && !pending && !errors && !(all ? Object.values(total).some(Boolean) : total[section]);

  return <Screen back location={self.data?.region} pageWidth={750}>
    <Heading title="사람·활동 통합 검색" />
    <Field label="무엇을 찾고 있나요?" placeholder="강아지 산책 또는 닉네임" value={draft} maxLength={120}
      returnKeyType="search" onChangeText={setDraft} onSubmitEditing={() => submit(draft)} />
    <Button label="검색" icon="search" onPress={() => submit(draft)} />
    {!searched && recent.length > 0 && <Card>
      <Heading title="최근 검색" />
      <Row style={wrap}>{recent.map((entry) => <Choice key={entry} label={entry} active={false} onPress={() => submit(entry)} />)}</Row>
      <Button label="최근 검색 지우기" variant="ghost" onPress={() => {
        setRecent([]);
        void AsyncStorage.removeItem(historyKey).catch(() => undefined);
      }} />
    </Card>}
    {searched && <>
      <Field label="생활권 필터" placeholder={self.data?.region ?? '마포구'} value={area} maxLength={30} onChangeText={setArea} />
      <Row style={wrap}>
        {Boolean(self.data?.region) && <Choice label="내 생활권" active={region === self.data?.region}
          onPress={() => setArea(region === self.data?.region ? '' : self.data?.region ?? '')} />}
        <Choice label="무료 활동" active={budget === 0} onPress={() => setBudget(budget === 0 ? undefined : 0)} />
        <Choice label="2만원 이하" active={budget === 20000} onPress={() => setBudget(budget === 20000 ? undefined : 20000)} />
        {(Object.keys(times) as When[]).filter((time) => time !== 'todayEvening' || intent.when === time)
          .map((time) => <Choice key={time} label={times[time]} active={when === time} onPress={() => setChosenTime(time)} />)}
      </Row>
      <Row style={wrap}>{(Object.keys(sections) as Section[]).map((entry) =>
        <Choice key={entry} label={sections[entry]} active={section === entry} onPress={() => setSection(entry)} />)}</Row>
      {pending && <Skeleton />}
      <ErrorText error={errors} retry={() => { void Promise.all([people.refetch(), groups.refetch(), catalog.refetch(), taxonomy.refetch()]); }} />
      {noMatches && <Empty title="이 조건에 맞는 결과가 없어요" icon="search">
        {when !== 'any' && <Button label="다른 시간대 보기" variant="secondary" onPress={() => setChosenTime('any')} />}
        {Boolean(region) && <Button label="다른 생활권도 보기" variant="secondary" onPress={() => setArea('')} />}
        {budget !== undefined && <Button label="참가비 조건 해제" variant="secondary" onPress={() => setBudget(undefined)} />}
        <NavRow href="/activities" title="공개된 활동 둘러보기" icon="compass" />
        <NavRow href="/connections" title="기존 친구에게 활동 제안" icon="users" />
      </Empty>}
      {noMatches && <WishForm key={query + ':' + region} region={region || self.data?.region || ''}
        suggestedActivity={intent.activityIds.size === 1 ? [...intent.activityIds][0] : undefined} />}
      {(all || section === 'activities') && activities.length > 0 && <>
        <Heading title="활동" />
        {activities.slice(0, all ? 3 : undefined).map((program) => <ProgramRow key={program.id} program={program} facts={byId.get(program.id)} />)}
      </>}
      {(all || section === 'groups') && matchingGroups.length > 0 && <>
        <Heading title="모임" />
        {matchingGroups.slice(0, all ? 3 : undefined).map((group) => <NavRow key={group.id} icon="users"
          href={{ pathname: '/group-recruitment/[id]', params: { id: group.id } }} title={group.name}
          subtitle={[group.area, '현재 ' + group.memberCount + '명', ...group.activityLabels].filter(Boolean).join(' · ')} />)}
      </>}
      {(all || section === 'groups') && groups.hasNextPage && <Button label="더 많은 모임 검색" variant="secondary"
        busy={groups.isFetchingNextPage} onPress={() => void groups.fetchNextPage()} />}
      {(all || section === 'programs') && programs.length > 0 && <>
        <Heading title="프로그램" />
        {programs.slice(0, all ? 3 : undefined).map((program) => <ProgramRow key={program.id} program={program} facts={byId.get(program.id)} />)}
      </>}
      {(all || section === 'venues') && facilities.length > 0 && <>
        <Heading title="시설" />
        {facilities.slice(0, all ? 3 : undefined).map((event) => <NavRow key={event.partnerId} icon="map-pin"
          href={experienceHref(event.id)} title={event.partnerName ?? event.title} subtitle={event.region + ' · ' + event.title} />)}
      </>}
      {(all || section === 'people') && foundPeople.length > 0 && <>
        <Heading title="사람" />
        {foundPeople.slice(0, all ? 3 : 30).map((person) => <PersonCard key={person.id} person={person} scope="global" />)}
        <NavRow href={{ ...peopleHref(), params: { query: intent.topic, region } }} title="사람 검색에서 자세히 보기" icon="search" />
      </>}
      {when !== 'any' && <T type="small">시간 조건은 일정이 공개된 활동과 프로그램에 적용돼요.</T>}
    </>}
  </Screen>;
}
