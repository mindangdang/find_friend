import { useState } from 'react';
import { Button, Card, Choice, Empty, ErrorText, Field, Heading, NavRow, Row, Screen, Skeleton, T } from '@/components/ui';
import { useActivityListContext, useMatchedFriends } from '@/features/activity-connections/api';
import { useSavedPrograms } from '@/features/experience-programs/api';
import { ActivitySearchFilters } from '@/features/experience-programs/ActivitySearchFilters';
import { activityMatcher, dayBoundary, initialFilters, orderActivity, validSearchDates } from '@/features/experience-programs/activity-search';
import { experienceHref, money, sessionTime } from '@/features/experience-programs/contract';
import { useFriendGroup, useFriendWallet, useGroupProgramCost } from '@/features/friend-groups/api';
import { useMutualPeer } from '@/features/experience-programs/connections-api';
import { peopleScope, usePeople } from '@/features/people-discovery/api';
import { useData } from '@/lib/api';
import { jointModes, useJointRecommendations, useJointWrite } from './api';

const modeLabel = { PREFERRED: '동반 선호', REQUIRED: '동반 필수' };
export function JointExperience({ peer, scope: scopeName, scopeId, cohort }: {
  peer?: string; scope?: string; scopeId?: string; cohort?: string;
}) {
  const recall = scopeName === 'recall';
  const groupScope = scopeName === 'friend_group';
  const matchedScope = scopeName === 'matched';
  const group = useFriendGroup(groupScope);
  const wallet = useFriendWallet(groupScope);
  const scope = peopleScope.safeParse(scopeName).data ?? 'global';
  const estimate = useGroupProgramCost(groupScope ? scopeId ?? '' : '', peer ?? '');
  const cost = estimate.data;
  const person = usePeople({ person: peer, scope, scopeId }, Boolean(peer) && !recall && !groupScope && !matchedScope);
  const mutual = useMutualPeer(recall ? scopeId : undefined, peer);
  const friends = useMatchedFriends(matchedScope);
  const matched = friends.data?.find((friend) => friend.id === peer && friend.introductionId === scopeId && friend.jointAllowed);
  const groupPeer = group.data?.room === scopeId ? group.data?.members.find((m) => m.id === peer && m.receive) : undefined;
  const selected = groupScope ? (groupPeer ? { nickname: groupPeer.name } : undefined)
    : recall ? (mutual.isError ? undefined : mutual.data) : matchedScope ? matched : person.data?.[0];
  const context = { peer, scope: groupScope ? 'friend_group' : recall ? 'recall' : matchedScope ? 'matched' : scope, scopeId };
  const [name, setName] = useState('');
  const [query, setQuery] = useState('');
  const partners = usePeople({ scope: 'global', query }, !peer && Boolean(cohort));
  const [filters, setFilters] = useState(() => initialFilters());
  const [preferNew, setPreferNew] = useState(false);
  const [openedAt] = useState(Date.now);
  const clock = useData('self').data?.now;
  const now = clock ? Date.parse(clock) : openedAt;
  const validDates = validSearchDates(filters);
  const region = filters.region.trim();
  const budget = filters.max ? Number(filters.max) : undefined;
  const dateReady = validDates && [filters.from, filters.to].every((field) => !field || field.length === 10);
  const [proposal, setProposal] = useState<string>();
  const [mode, setMode] = useState<typeof jointModes[number]>('PREFERRED');
  const candidates = useJointRecommendations({ ...context, cohort, region: region || undefined,
    budget: budget !== undefined && budget <= 10_000_000 ? budget : undefined,
    from: dateReady ? dayBoundary(filters.from) : undefined, to: dateReady ? dayBoundary(filters.to, true) : undefined,
    preferNew: scope === 'friends' && preferNew,
  }, Boolean(selected));
  const write = useJointWrite();
  const local = useActivityListContext(candidates.data?.map(({ program }) => program.id) ?? [], []);
  const saved = useSavedPrograms(filters.saved);
  const distanceById = new Map(local.data?.map((item) => [item.id, item.km]));
  const savedIds = new Set(saved.data?.map(({ id }) => id));
  const matches = activityMatcher(filters, now);
  const visible = validDates ? orderActivity((candidates.data ?? []).map((result) => ({
    result, id: result.program.id, title: result.program.title, size: 'large' as const, topic: [result.program.activity],
    region: result.program.region, price: result.program.price, km: distanceById.get(result.program.id), saved: savedIds.has(result.program.id),
    starts: [result.program.nextStartsAt ?? result.program.startsAt ?? ''].filter(Boolean), available: result.program.available,
    beginner: result.program.beginner,
  })).filter(matches), filters.sort) : [];
  const pending = person.isLoading || mutual.isLoading || candidates.isFetching || groupScope && group.isPending ||
    matchedScope && friends.isLoading || filters.saved && saved.isLoading || Boolean(filters.nearby) && local.isLoading;
  return <Screen back tabbed pageWidth={860}>
    <Heading title="활동" subtitle={selected ? selected.nickname + '님과 함께할 활동을 골라요.' : '공동 참여'} />
    <ErrorText error={person.error ?? mutual.error ?? partners.error ?? candidates.error ?? write.error ?? group.error ??
      estimate.error ?? wallet.error ?? friends.error ?? saved.error ?? (filters.nearby ? local.error : null)} />
    {!peer && cohort ? <Card>
      <Heading title="함께할 사람 고르기" />
      <Field label="이름이나 관심사" value={name} onChangeText={setName} maxLength={120} />
      <Button label="사람 검색" icon="search" onPress={() => setQuery(name.trim())} />
      {partners.isFetching && <Skeleton />}
      {partners.data?.map((partner) => <NavRow key={partner.id} title={partner.nickname} icon="user"
        href={{ pathname: '/activities', params: { peer: partner.id, cohort } }} />)}
      {partners.data?.length === 0 && <T>조건에 맞는 공개 프로필이 없어요.</T>}
    </Card> : null}
    {selected && !cohort && scope === 'friends' && <Choice label="친구와 새로운 활동 먼저" icon="compass"
      active={preferNew} onPress={() => setPreferNew(!preferNew)} />}
    {selected && !cohort && <ActivitySearchFilters value={filters} onChange={setFilters} canSave
      distance={local.data?.some((item) => item.km != null) === true} />}
    {pending && <Skeleton />}
    {selected && !pending && <T type="small" accessibilityLiveRegion="polite">검색 결과 {visible.length}개</T>}
    {selected && !pending && visible.length === 0 && <Empty title="조건에 맞는 모집이 없어요" icon="calendar">
      <NavRow href="/activities" title="전체 활동 보기" icon="compass" />
    </Empty>}
    {selected && visible.map(({ result: { program, venue, version, reason, recipientRegistered } }) => <Card key={program.id}>
      <NavRow href={experienceHref(program.id)} title={program.title} icon="calendar"
        subtitle={(program.startsAt ? sessionTime(program.startsAt) + ' · ' : '') + venue + ' · ' + money(program.price)} />
      <T>{reason} 두 사람의 일정, 이동과 비용은 응답 전에 확인해 주세요.</T>
      {proposal === program.id ? <>
        {!recipientRegistered && <Row style={{ flexWrap: 'wrap' }}>{jointModes.map((option) => <Choice key={option} label={modeLabel[option]}
          active={mode === option} onPress={() => setMode(option)} />)}</Row>}
        <T type="small">{recipientRegistered ? '내 신청 조건을 확인하고, 상대는 확정된 자리를 유지해요.' :
          mode === 'REQUIRED' ? '두 사람의 참가 조건이 모두 충족돼야 확정돼요.' : '승인과 수납은 각자 진행해요.'}</T>
        {groupScope && cost != null && <T type="small">{cost ? '보유 ' + (wallet.data?.balance ?? 0) + 'P · 제안 비용 ' + cost + 'P' : '공동 참여 제안 무료'}</T>}
        <Button label={'같이하자고 제안 보내기' + (groupScope && cost ? ' · ' + cost + 'P' : '')}
          disabled={groupScope && (cost == null || (wallet.data?.balance ?? 0) < cost)} busy={write.isPending} onPress={() => write.mutate({
          action: 'request', body: { ...context, cohort: program.id, version, mode: recipientRegistered ? 'PREFERRED' : mode },
        }, { onSuccess: () => setProposal(undefined) })} />
      </> : <Button label="활동 같이할래요?" variant="secondary" onPress={() => { setProposal(program.id); write.reset(); }} />}
    </Card>)}
    {write.isSuccess && <T accessibilityLiveRegion="polite">공동 참여 제안을 보냈어요.</T>}
    <NavRow href={{ pathname: '/social', params: { section: 'requests', request: 'joint' } }} title="보내고 받은 공동 참여" icon="mail" />
    {!selected && (person.data?.length === 0 || mutual.data === null || (!peer && !cohort) || groupScope && group.isFetched || matchedScope && friends.isFetched) &&
      <Empty title="함께할 상대를 다시 골라 주세요" icon="users" />}
  </Screen>;
}
