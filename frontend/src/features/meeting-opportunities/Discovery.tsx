import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { Avatar } from '@/components/photos';
import { Badge, Button, Card, Choice, Empty, ErrorText, Field, Heading, NavRow, Row, Screen, Skeleton, T, useColors } from '@/components/ui';
import { useIntentCatalog } from '@/features/meeting-intents/api';
import { activitySearchKey, matchingActivities, purposeLabels } from '@/features/meeting-intents/contract';
import { useProposals } from '@/features/meeting-proposals/api';
import { DiscoveryStories } from '@/features/social-stories/DiscoveryStories';
import { trackMarketEvent, useMarketCohort } from '@/features/market-experiments/api';
import { useApp, useData } from '@/lib/api';
import { useOpportunityPeople, useOpportunitySettings, type OpportunityPerson } from './api';

export function ActivitySearch({ activity, searchText = '', choose, suggestions = 5 }: {
  activity?: string; searchText?: string; choose: (activity: string) => void; suggestions?: number;
}) {
  const uid = useApp((state) => state.uid);
  const catalog = useIntentCatalog(uid ?? undefined);
  const [input, setInput] = useState(searchText);
  const query = input.trim();
  const entries = catalog.data ? matchingActivities(catalog.data, query).slice(0, query ? 10 : suggestions) : [];
  return <>
    <Field label="활동 검색" value={input} onChangeText={setInput} placeholder="산책, 카페, 독서…" maxLength={50} />
    <ErrorText error={catalog.error} retry={() => void catalog.refetch()} />
    {catalog.isPending && <Skeleton />}
    <Row style={{ flexWrap: 'wrap' }}>
      {entries.map((entry) => <Choice key={entry.id} label={entry.label} active={activity === entry.id}
        onPress={() => choose(entry.id)} />)}
    </Row>
    {query && catalog.data && !entries.length ? <T type="small">일치하는 활동이 없어요. 다른 이름으로 검색해 보세요.</T> : null}
  </>;
}

export function PersonRow({ person }: { person: OpportunityPerson }) {
  const colors = useColors();
  const activities = [...new Set(person.offers.flatMap((offer) => offer.activities.map((activity) => activity.label)))].slice(0, 4);
  return <Card>
    <Row style={{ alignItems: 'center' }}>
      <Avatar path={person.photo} name={person.nickname} size={48} />
      <View style={{ flex: 1, gap: 3 }}>
        <T type="h3">{person.nickname}</T>
        <T type="small" color={colors.textSecondary}>{person.region}{person.minutes == null ? '' : ` · 대중교통 약 ${person.minutes}분`}</T>
      </View>
    </Row>
    {activities.length > 0 ? <Row style={{ flexWrap: 'wrap' }}>{activities.map((label) => <Badge key={label}>{label}</Badge>)}</Row>
      : person.otherActivities && <T type="small">새 활동 제안을 받아요.</T>}
    <Button label={person.nickname + '님과 할 활동 보기'} icon="arrow-right" variant="secondary"
      onPress={() => router.push({ pathname: '/profile/[id]', params: { id: person.id, v7: '1' } })} />
  </Card>;
}

export default function Discovery() {
  const self = useData('self');
  const cohort = useMarketCohort();
  const activityFirst = cohort.data?.cohort === 'B';
  const people = useOpportunityPeople({}, !activityFirst);
  const proposals = useProposals();
  const pending = proposals.data?.filter((item) => (item.myStatus === 'INVITED' && item.status === 'PROPOSED') ||
    (item.myStatus === 'JOINED' && item.status === 'CONSENT_PENDING' && !item.myConsent)).length;
  const openPeople = () => {
    trackMarketEvent('people_browsed');
    router.push('/meeting-opportunities');
  };
  return <Screen location={self.data?.region} pageWidth={680}>
    <View style={{ gap: 12 }}>
      <Heading title="오늘 누구와 무엇을 할까요?" />
      {cohort.data?.cohort === 'A' ? <Button label="함께할 사람 보기" icon="users" onPress={openPeople} /> : null}
      {cohort.data?.cohort !== 'A' ? <ActivitySearch choose={(activity) => {
        trackMarketEvent('activities_browsed');
        router.push({ pathname: '/meeting-opportunities', params: { activity } });
      }} /> : null}
      <Row style={{ flexWrap: 'wrap' }}>
        {cohort.data?.cohort !== 'A' && <Button label="사람부터 보기" icon="users" variant="ghost" compact onPress={openPeople} />}
        {cohort.data?.cohort === 'A' && <Button label="활동부터 찾기" icon="search" variant="secondary" compact
          onPress={() => router.push('/meeting-opportunities?focus=activity')} />}
        <Button label="내 만남 의사" icon="clock" variant="ghost" compact onPress={() => router.push('/meeting-intent')} />
      </Row>
    </View>
    <NavRow href="/story?v7=1" title="내 스토리" subtitle="일상 또는 함께하고 싶은 활동" icon="message-circle" />
    <T type="h2" accessibilityRole="header">함께할 수 있는 만남</T>
    {pending ? <NavRow href="/meetings?section=proposals" title="확인할 약속 제안" subtitle={pending + '건'} icon="mail" /> : null}
    {activityFirst && <NavRow href="/activities" title="놀거리 둘러보기" icon="compass" />}
    {!activityFirst && people.isPending && <Skeleton count={1} />}
    {!activityFirst && people.error && <ErrorText error={people.error} retry={() => void people.refetch()} />}
    {!activityFirst && people.data?.slice(0, 3).map((person) => <PersonRow key={person.id} person={person} />)}
    {!activityFirst && !people.isPending && !people.error && !people.data?.length && <Empty icon="users" title="조건이 맞는 친구를 찾는 중이에요">
      <NavRow href="/meet-together-settings" title="내 활동 공개 설정" icon="sliders" />
      <NavRow href="/try-together" title="생활권 활동 모아보기" icon="map-pin" />
    </Empty>}
    <DiscoveryStories />
  </Screen>;
}

export function matchingActivityId(title: string, catalog: Parameters<typeof matchingActivities>[0] | undefined) {
  const key = activitySearchKey(title);
  return catalog?.activities.find((activity) => [activity.label, ...activity.aliases].some((name) => activitySearchKey(name) === key))?.id;
}

export function OpportunitySettings() {
  const { settings, update } = useOpportunitySettings();
  const current = settings.data;
  return <Screen back pageWidth={570}>
    <Heading title="발견과 약속 공개" />
    {settings.isPending && <Skeleton />}
    <ErrorText error={settings.error ?? update.error} retry={() => void settings.refetch()} />
    {current && <Card>
      <T>조건이 맞는 인증 회원에게 프로필과 공개한 만남 의사를 보여줄 수 있어요.</T>
      <Button label={current.discoverable ? '발견에서 숨기기' : '발견에서 내 활동 공개하기'} icon="eye" busy={update.isPending}
        onPress={() => update.mutate({ discoverable: !current.discoverable, otherActivities: false })} />
      {current.discoverable && <Choice label="내가 올리지 않은 활동 제안도 받기" active={current.otherActivities}
        onPress={() => { if (!update.isPending) update.mutate({ discoverable: true, otherActivities: !current.otherActivities }); }} />}
      <NavRow href="/meeting-intent" title="활동별 공개 범위 설정" icon="clock" />
    </Card>}
  </Screen>;
}

export function purposeLabel(key: string) {
  return purposeLabels[key as keyof typeof purposeLabels] ?? key;
}
