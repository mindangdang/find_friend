import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Brand, Button, Empty, ErrorText, Heading, NavRow, Row, Screen, Skeleton, T } from '@/components/ui';
import { useActivityFacts, useActivityListContext } from '@/features/activity-connections/api';
import { useFriendGroup, useGroupActivities } from '@/features/friend-groups/api';
import { useIntentCatalog } from '@/features/meeting-intents/api';
import { useRecruitmentList } from '@/features/recruitment/api';
import { useApp, useData } from '@/lib/api';
import { useProgramCatalog, useSavedPrograms } from './api';
import { ActivityList } from './ActivityList';
import { ActivitySearchFilters } from './ActivitySearchFilters';
import { initialFilters, activityMatcher, orderActivity, validSearchDates, type ActivitySearchFields } from './activity-search';
import { money, sessionTime, type Program } from './contract';
import type { RecruitmentCard } from '@/features/recruitment/contract';
import type { FriendActivity } from '@/features/friend-groups/api';
import { WishForm } from './ActivityDemand';

type ActivitySearchItem = ActivitySearchFields & (
  { source: 'group'; activity: FriendActivity } |
  { source: 'program'; activity: Program } |
  { source: 'community'; activity: RecruitmentCard }
);

export default function ProgramCatalog({ mode = 'public' }: { mode?: 'public' | 'activities' }) {
  const params = useLocalSearchParams();
  const uid = useApp((state) => state.uid);
  const initial = initialFilters(params);
  const self = useData('self');
  const publicView = mode === 'public';
  return <Screen header={!publicView} tabbed={!publicView} location={self.data?.region} pageWidth={860}>
    {publicView ? <>
      <Brand />
      <Heading title="참여할 수 있는 체험" />
      <NavRow href={self.data?.active ? '/activities' : '/onboarding'}
        title={self.data?.active ? '활동 탭 열기' : '로그인 또는 가입'} icon="arrow-right" />
    </> : <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
      <Heading title="활동" />
      <NavRow href="/experience-partners" title="공급자 신청" icon="plus" push />
    </Row>}
    <SearchResults key={JSON.stringify([uid, initial.q, initial.region, initial.max])}
      initial={initial} active={!publicView && self.data?.active === true} />
  </Screen>;
}

function SearchResults({ initial, active }: { initial: ReturnType<typeof initialFilters>; active: boolean }) {
  const [filters, setFilters] = useState(initial);
  const uid = useApp((state) => state.uid);
  const self = useData('self').data;
  const [openedAt] = useState(Date.now);
  const now = self?.now ? Date.parse(self.now) : openedAt;
  const catalog = useProgramCatalog();
  const saved = useSavedPrograms(active && filters.saved);
  const taxonomy = useIntentCatalog(active ? uid ?? undefined : undefined);
  const community = useRecruitmentList(undefined, active);
  const group = useFriendGroup(active);
  const room = active && group.data?.state === 'ACTIVE' && !group.data.introRequired ? group.data.room ?? '' : '';
  const groupActivities = useGroupActivities(room);
  const publicPrograms = filters.saved && active ? saved.data ?? [] : catalog.data ?? [];
  const communityCards = active ? community.data?.pages.flatMap((page) => page.groups) ?? [] : [];
  const local = useActivityListContext(active ? publicPrograms.map((item) => item.id) : [], communityCards.map((item) => item.id));
  const distances = new Map(local.data?.map((item) => [item.scope + ':' + item.id, item.km]));
  const topics = new Map(taxonomy.data?.activities.map((item) => [item.id, [item.label, ...item.aliases]]));
  const groupSlots = (item: FriendActivity) => item.chosen ? [item.options[item.chosen - 1]] : item.options;
  const items: ActivitySearchItem[] = [
    ...publicPrograms.map((activity): ActivitySearchItem => ({
      source: 'program', id: activity.id, title: activity.title, activity, size: 'large',
      topic: topics.get(activity.activity) ?? [activity.activity], region: activity.region,
      starts: [activity.nextStartsAt ?? activity.startsAt ?? ''].filter(Boolean), available: activity.available,
      price: activity.price, km: distances.get('program:' + activity.id), saved: filters.saved && active, beginner: activity.beginner,
    })),
    ...communityCards.map((activity): ActivitySearchItem => ({
      source: 'community', id: activity.id, title: activity.name, activity, size: 'small', region: activity.area,
      topic: [...activity.activityIds, ...activity.activityLabels], starts: [], available: activity.status === 'OPEN' && activity.slots > 0,
      km: distances.get('community:' + activity.id),
    })),
    ...(room ? groupActivities.data ?? [] : []).filter((item) =>
      item.state !== 'CANCELLED' && groupSlots(item).some((slot) => Date.parse(slot) >= now)).map((activity): ActivitySearchItem => ({
      source: 'group', id: activity.id, title: activity.title, activity, size: 'small', topic: [],
      starts: groupSlots(activity).filter((slot) => Date.parse(slot) >= now), available: activity.state === 'VOTING' && !activity.commitmentStarted,
      price: activity.budget || (activity.costNote ? undefined : 0),
    })),
  ];
  const visible = validSearchDates(filters) ? orderActivity(items.filter(activityMatcher(filters, now)), filters.sort) : [];
  const programs = visible.flatMap((item) => item.source === 'program' ? [item.activity] : []);
  const groups = visible.flatMap((item) => item.source === 'community' ? [item.activity] : []);
  const facts = useActivityFacts(programs.map(({ id }) => id));
  const byId = new Map(facts.data?.map((item) => [item.id, item]));
  const pending = (filters.saved ? saved.isLoading : catalog.isLoading) || active && (group.isLoading || community.isLoading || groupActivities.isLoading
    || Boolean(filters.nearby) && local.isLoading);
  const error = catalog.error ?? saved.error ?? group.error ?? community.error ?? groupActivities.error ?? (filters.nearby ? local.error : null);
  const cards = visible.filter((item) => item.source === 'group');
  return <>
    <ActivitySearchFilters value={filters} onChange={setFilters} canSave={active} distance={local.data?.some((item) => item.km != null) === true} />
    {pending && <Skeleton count={2} />}
    <ErrorText error={error} retry={() => {
      void Promise.all([filters.saved ? saved.refetch() : catalog.refetch(), active ? community.refetch() : null,
        active ? group.refetch() : null, room ? groupActivities.refetch() : null, filters.nearby ? local.refetch() : null]);
    }} />
    {!pending && <T type="small" accessibilityLiveRegion="polite">검색 결과 {visible.length}개</T>}
    {!pending && !error && !visible.length && <Empty title="이 조건에 맞는 활동이 없어요" icon="search" />}
    <ActivityList programs={programs} groups={groups} facts={byId} active={active} detailFirst
      order={visible.map((item) => item.source + ':' + item.id)}
      groupActivities={cards.map((item) => ({
        id: item.id, title: item.title, time: item.starts[0] ? sessionTime(item.starts[0]) : undefined,
        price: item.price === undefined ? undefined : money(item.price),
        status: item.activity.state === 'CONFIRMED' ? '일정 확정' : '친구 그룹 활동',
      }))} />
    {active && filters.size !== 'large' && community.hasNextPage && !filters.saved &&
      <Button label="동네 모임 더 검색" variant="secondary" busy={community.isFetchingNextPage} onPress={() => void community.fetchNextPage()} />}
    {active && Boolean(uid) && <WishForm key={uid} region={self?.region ?? ''} />}
  </>;
}
