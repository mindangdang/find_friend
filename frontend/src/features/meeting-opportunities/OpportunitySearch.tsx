import { randomUUID } from 'expo-crypto';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Badge, Button, Card, Choice, Empty, ErrorText, Heading, NavRow, Row, Screen, Skeleton, T } from '@/components/ui';
import { useIntentCatalog } from '@/features/meeting-intents/api';
import { emptySearch, purposeLabels } from '@/features/meeting-intents/contract';
import { useProposalOptions, useProposalWrite, type Combination } from '@/features/meeting-proposals/api';
import { ProposalRow } from '@/features/meeting-proposals/ProposalRow';
import { ProposalTerms } from '@/features/meeting-proposals/ProposalTerms';
import { openGroupSearch } from '@/features/recruitment/navigation';
import { usePeerStory } from '@/features/social-stories/api';
import { trackMarketEvent } from '@/features/market-experiments/api';
import { idSchema } from '@/infrastructure/supabase/contracts';
import { useApp } from '@/lib/api';
import { dateLabel } from '@/lib/format';
import { ActivitySearch, PersonRow } from './Discovery';
import { useOpportunityPeople } from './api';

type Purpose = keyof typeof purposeLabels;
const activityPattern = /^[a-z][a-z0-9-]{1,39}$/u;

export default function OpportunitySearch() {
  const params = useLocalSearchParams<{ activity?: string; purpose?: string; person?: string; story?: string; focus?: string; q?: string }>();
  const activity = typeof params.activity === 'string' && activityPattern.test(params.activity) ? params.activity : undefined;
  const person = idSchema.safeParse(params.person).data;
  const storyId = idSchema.safeParse(params.story).data;
  const purpose = Object.hasOwn(purposeLabels, params.purpose ?? '') ? params.purpose as Purpose : 'friend';
  return <Screen back pageWidth={670}>
    <Heading title="함께할 사람과 활동" />
    <ActivitySearch activity={activity} searchText={typeof params.q === 'string' ? params.q.slice(0, 50) : ''}
      choose={(value) => {
        trackMarketEvent('activities_browsed');
        router.setParams({ activity: value, story: undefined, focus: undefined });
      }} />
    {activity ? <ActivityResults key={activity + purpose + (person ?? '') + (storyId ?? '')}
      activity={activity} purpose={purpose} person={person} storyId={storyId} /> :
      params.focus !== 'activity' ? <PeopleResults person={person} /> : null}
  </Screen>;
}

function PeopleResults({ person }: { person?: string }) {
  const people = useOpportunityPeople({ person });
  return <>
    {people.isPending && <Skeleton />}
    <ErrorText error={people.error} retry={() => void people.refetch()} />
    {people.data?.map((item) => <PersonRow key={item.id} person={item} />)}
    {!people.isPending && !people.error && !people.data?.length && <Empty title="조건이 맞는 친구가 아직 없어요" icon="users" />}
  </>;
}

function ActivityResults({ activity, purpose, person, storyId }: { activity: string; purpose: Purpose; person?: string; storyId?: string }) {
  const uid = useApp((state) => state.uid);
  const catalog = useIntentCatalog(uid ?? undefined);
  const focused = useOpportunityPeople({ person }, Boolean(person));
  const otherPeople = useOpportunityPeople({ activity, purpose });
  const choices = useProposalOptions({ activity, purpose, person });
  const source = usePeerStory(storyId ? person ?? '' : '', true);
  const story = source.data?.id === storyId && source.data?.activity?.id === activity ? source.data : undefined;
  const [selected, setSelected] = useState<string[]>(person ? [person] : []);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<{ id: string; combination?: Combination }>();
  const create = useProposalWrite();
  const actual = catalog.data?.activities.find((item) => item.id === activity);
  const focus = focused.data?.[0];
  const candidates = (otherPeople.data ?? []).filter((item) => item.id !== person);
  const names = new Map([...(focus ? [focus] : []), ...candidates].map((item) => [item.id, item.nickname]));
  return <>
    <T type="h2" accessibilityRole="header">{actual?.label ?? '이 활동'}</T>
    {focus && <T>함께하고 싶은 사람 · {focus.nickname}</T>}
    {storyId && !source.isPending && !story && <T>스토리의 공개 기간이나 제안 조건이 바뀌었어요.</T>}
    <Row style={{ flexWrap: 'wrap' }}>{Object.entries(purposeLabels).map(([key, label]) => <Choice key={key} label={label}
      active={purpose === key} onPress={() => router.setParams({ purpose: key, story: undefined })} />)}</Row>
    {choices.isPending && <Skeleton />}
    <ErrorText error={otherPeople.error ?? choices.error ?? focused.error} />
    {choices.data?.combinations.length ? <T type="h3" accessibilityRole="header">시간이 맞는 소그룹 후보</T> : null}
    {choices.data?.combinations.map((group) => <Card key={group.ids.join(',') + group.startsAt}>
      <T type="h3">{group.names.join(' · ')}</T>
      <Badge icon="clock">공개 조건이 맞는 시간 · 참여 응답 전</Badge>
      <T>{dateLabel(group.startsAt)} · {group.venue} 제안 · 1인 0원 조건</T>
      <Button label="이 조합으로 제안 준비" variant="secondary" icon="users" disabled={Boolean(storyId)} onPress={() => {
        trackMarketEvent('opportunity_viewed');
        setSelected(group.ids); setOpen(false); setDraft({ id: randomUUID(), combination: group });
      }} />
    </Card>)}
    {choices.data?.open.length ? <T type="h3" accessibilityRole="header">참여할 수 있는 제안</T> : null}
    {choices.data?.open.map((item) => <ProposalRow key={item.id} item={item} />)}
    <T type="h3" accessibilityRole="header">직접 제안할 사람</T>
    <T type="small">참여 전 후보예요. 공통 일정과 실제 비용은 제안에서 확인해요.</T>
    {candidates.map((item) => <Card key={item.id}>
      <T type="h3">{item.nickname}</T>
      <T type="small">{item.region}{item.minutes == null ? '' : ` · 대중교통 약 ${item.minutes}분`} · {item.matched ? '공개한 의사와 일치' : '새 활동에 열려 있음'}</T>
      <Row style={{ flexWrap: 'wrap' }}>
        <Choice label={item.nickname + '님 선택'} active={selected.includes(item.id)} onPress={() => setSelected((current) =>
          current.includes(item.id) ? current.filter((id) => id !== item.id) : current.length < 3 ? [...current, item.id] : current)} />
        <Button label="프로필" variant="ghost" compact onPress={() =>
          router.push({ pathname: '/profile/[id]', params: { id: item.id, v7: '1' } })} />
      </Row>
    </Card>)}
    {!otherPeople.isPending && !candidates.length && <T>조건이 맞는 후보가 아직 없어요. 공개 모집을 열 수 있어요.</T>}
    <Choice label="조건이 맞는 사람에게 모집 열기" active={open} onPress={() => setOpen(!open)} />
    <T type="small">첫 만남 3~4명 · 선택 {selected.length + 1}명 (나 포함)</T>
    {draft && choices.data
      ? <ProposalTerms key={draft.id} venues={choices.data.venues} depositAmount={choices.data.depositAmount} initial={draft.combination ?? (story?.availableAt
        ? { startsAt: story.availableAt, endsAt: new Date(Date.parse(story.availableAt) + (story.durationMinutes ?? 60) * 60000).toISOString() } : undefined)}
        label="만남 제안 보내기" busy={create.isPending} blocked={(!open && selected.length < 2) || Boolean(storyId && !story)}
        submit={(terms) => create.mutate({ action: 'create', body: { ...terms, activity, purpose, people: selected, open,
          requestId: draft.id, ...(story && { story: story.id, storyPerson: person }) } },
        { onSuccess: (item) => router.replace({ pathname: '/meeting-proposal/[id]', params: { id: item.id } }) })} />
      : <Button label="만남 제안 준비" icon="calendar" disabled={!choices.data || (!open && selected.length < 2) || Boolean(storyId && !story)}
        onPress={() => setDraft({ id: randomUUID() })} />}
    {selected.length ? <T type="small">선택 · {selected.map((id) => names.get(id)).filter(Boolean).join(' · ')}</T> : null}
    <ErrorText error={create.error} />
    <Button label="이 활동을 모집 중인 그룹 보기" variant="ghost" icon="users" onPress={() =>
      openGroupSearch({ ...emptySearch(), activities: [{ id: activity }], purpose })} />
    <NavRow href="/meet-together-settings" title="내 공개 범위 관리" icon="sliders" />
  </>;
}
