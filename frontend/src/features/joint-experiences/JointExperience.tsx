import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Badge, Button, Card, Choice, Empty, ErrorText, Field, Heading, NavRow, Row, Screen, Skeleton, T } from '@/components/ui';
import { experienceHref, money, sessionTime } from '@/features/experience-programs/contract';
import { useFriendGroup, useFriendWallet, useGroupProgramCost } from '@/features/friend-groups/api';
import { useMutualPeer } from '@/features/experience-programs/connections-api';
import { peopleScope, usePeople } from '@/features/people-discovery/api';
import { idSchema, type RpcBody } from '@/infrastructure/supabase/contracts';
import { jointModes, useJointRecommendations, useJointRequests, useJointWrite } from './api';

const modeLabel = { PREFERRED: '동반 선호', REQUIRED: '동반 필수' };
const stateLabel = {
  PENDING: '상대 응답 대기', ACCEPTED: '개별 참가 조건 확인 중', CONFIRMED: '두 사람 참가 확정',
  DECLINED: '거절됨', WITHDRAWN: '철회됨', UNAVAILABLE: '공동 참여 불가',
};

export function JointExperience() {
  const params = useLocalSearchParams<{ peer?: string; scope?: string; scopeId?: string; cohort?: string }>();
  const peer = idSchema.safeParse(params.peer).data;
  const recall = params.scope === 'recall';
  const groupScope = params.scope === 'friend_group';
  const group = useFriendGroup(groupScope);
  const wallet = useFriendWallet(groupScope);
  const scope = peopleScope.safeParse(params.scope).data ?? 'global';
  const scopeId = idSchema.safeParse(params.scopeId).data;
  const estimate = useGroupProgramCost(groupScope ? scopeId ?? '' : '', peer ?? '');
  const cost = estimate.data;
  const cohort = idSchema.safeParse(params.cohort).data;
  const person = usePeople({ person: peer, scope, scopeId }, Boolean(peer) && !recall && !groupScope);
  const mutual = useMutualPeer(recall ? scopeId : undefined, peer);
  const groupPeer = group.data?.room === scopeId ? group.data?.members.find((m) => m.id === peer && m.receive) : undefined;
  const selected = groupScope ? (groupPeer ? { nickname: groupPeer.name } : undefined)
    : recall ? (mutual.isError ? undefined : mutual.data) : person.data?.[0];
  const context = { peer, scope: groupScope ? 'friend_group' : recall ? 'recall' : scope, scopeId };
  const [name, setName] = useState('');
  const [query, setQuery] = useState('');
  const partners = usePeople({ scope: 'global', query }, !peer && Boolean(cohort));
  const [budget, setBudget] = useState('');
  const [region, setRegion] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const expectedDate = /^\d{4}-\d{2}-\d{2}$/;
  const dateInvalid = [from, to].some((day) => day && (!expectedDate.test(day) || Number.isNaN(Date.parse(day))
    || new Date(day).toISOString().slice(0, 10) !== day)) || Boolean(from && to && from > to);
  const [preferNew, setPreferNew] = useState(false);
  const [criteria, setCriteria] = useState<RpcBody>({});
  const [proposal, setProposal] = useState<string>();
  const [mode, setMode] = useState<typeof jointModes[number]>('PREFERRED');
  const candidates = useJointRecommendations({ ...context, cohort, ...criteria, preferNew: scope === 'friends' && preferNew }, Boolean(selected));
  const write = useJointWrite();
  return <Screen back pageWidth={700}>
    <Heading title="함께할 프로그램 추천" subtitle={selected ? selected.nickname + '님과 함께할 활동을 골라요.' : undefined} />
    <ErrorText error={person.error ?? mutual.error ?? partners.error ?? candidates.error ?? write.error ?? group.error ?? estimate.error ?? wallet.error} />
    {!peer && cohort ? <Card>
      <Heading title="함께할 사람 고르기" />
      <Field label="이름이나 관심사" value={name} onChangeText={setName} maxLength={120} />
      <Button label="사람 검색" icon="search" onPress={() => setQuery(name.trim())} />
      {partners.isFetching && <Skeleton />}
      {partners.data?.map((partner) => <NavRow key={partner.id} title={partner.nickname} icon="user"
        href={{ pathname: '/joint-experience', params: { peer: partner.id, cohort } }} />)}
      {partners.data?.length === 0 && <T>조건에 맞는 공개 프로필이 없어요.</T>}
    </Card> : null}
    {selected && !cohort && scope === 'friends' && <Choice label="친구와 새로운 활동 먼저" icon="compass"
      active={preferNew} onPress={() => setPreferNew(!preferNew)} />}
    {selected && !cohort && <RecommendationFilters from={from} to={to} setFrom={setFrom} setTo={setTo} region={region} setRegion={setRegion}
      budget={budget} setBudget={setBudget} dateInvalid={dateInvalid} onApply={() => setCriteria({
        budget: budget ? Number(budget) : undefined, region: region.trim(),
        from: from ? from + 'T00:00:00+09:00' : undefined, to: to ? to + 'T23:59:59+09:00' : undefined,
      })} />}
    {person.isFetching || mutual.isLoading || candidates.isFetching || groupScope && group.isPending ? <Skeleton /> : null}
    {selected && candidates.data?.length === 0 && <Empty title="조건에 맞는 모집이 없어요" icon="calendar">
      <NavRow href="/activities" title="다른 활동 보기" icon="compass" />
    </Empty>}
    {selected && candidates.data?.map(({ program, venue, version, reason, recipientRegistered }) => <Card key={program.id}>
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
    <NavRow href="/joint-requests" title="보내고 받은 공동 참여" icon="mail" />
    {!selected && (person.data?.length === 0 || mutual.data === null || (!peer && !cohort) || groupScope && group.isFetched) &&
      <Empty title="함께할 상대를 다시 골라 주세요" icon="users" />}
  </Screen>;
}

function RecommendationFilters({ from, to, setFrom, setTo, region, setRegion, budget, setBudget, dateInvalid, onApply }: {
  from: string; to: string; setFrom: (value: string) => void; setTo: (value: string) => void;
  region: string; setRegion: (value: string) => void; budget: string; setBudget: (value: string) => void;
  dateInvalid: boolean; onApply: () => void;
}) {
  const [open, setOpen] = useState(false);
  return <>
    <Choice label={open ? '추천 조건 접기' : '날짜·생활권·예산으로 좁히기'} icon="sliders" active={open} onPress={() => setOpen(!open)} />
    {open && <Card>
      <Field label="최대 참가비 (원)" value={budget} onChangeText={setBudget} keyboardType="number-pad" maxLength={8} />
      <Field label="희망 생활권" value={region} onChangeText={setRegion} maxLength={60} />
      <Field label="가능한 첫 날짜 (YYYY-MM-DD)" value={from} onChangeText={setFrom} maxLength={10} />
      <Field label="가능한 마지막 날짜 (YYYY-MM-DD)" value={to} onChangeText={setTo} maxLength={10} />
      {dateInvalid && <T type="small">날짜 형식과 시작·종료 순서를 확인해 주세요.</T>}
      <Button label="이 조건으로 보기" icon="search"
        disabled={dateInvalid || Boolean(budget && (!/^\d+$/.test(budget) || Number(budget) > 10000000))}
        onPress={onApply} />
    </Card>}
  </>;
}

export function JointRequests() {
  const requests = useJointRequests();
  const write = useJointWrite();
  return <Screen back pageWidth={700}>
    <Heading title="공동 참여" />
    {requests.isFetching && !requests.data && <Skeleton />}
    <ErrorText error={requests.error ?? write.error} retry={() => void requests.refetch()} />
    {requests.data?.length === 0 && <Empty title="아직 공동 참여 제안이 없어요" icon="calendar" />}
    {requests.data?.map((request) => {
      const mutate = (action: 'accept' | 'decline' | 'withdraw') => write.mutate({ action, body: { id: request.id } });
      return <Card key={request.id}>
        <Badge>{stateLabel[request.state]}</Badge>
        <NavRow href={experienceHref(request.cohort)} title={request.title} icon="calendar"
          subtitle={request.peer + ' · ' + modeLabel[request.mode] + ' · 1인 ' + money(request.price)} />
        {request.state === 'PENDING' && request.incoming && <>
          <T>프로그램 상세에서 일정과 취소 조건을 확인한 뒤 각자의 참가 신청에 동의해 주세요.</T>
          <Button label="조건을 확인하고 같이 참여하기" busy={write.isPending} onPress={() => mutate('accept')} />
          <Button label="제안 거절" variant="secondary" disabled={write.isPending} onPress={() => mutate('decline')} />
        </>}
        {(request.state === 'PENDING' && !request.incoming || request.state === 'ACCEPTED' || request.state === 'CONFIRMED') &&
          <Button label={request.state === 'PENDING' ? '제안 철회' : '공동 신청 취소'} variant="secondary"
            disabled={write.isPending} onPress={() => mutate('withdraw')} />}
        {request.state === 'UNAVAILABLE' && <T>모집 상태를 확인하고 개별 신청이나 다른 프로그램을 선택할 수 있어요.</T>}
      </Card>;
    })}
  </Screen>;
}
