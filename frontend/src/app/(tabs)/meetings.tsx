import { Fragment } from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Badge, Button, Card, Choice, Empty, ErrorText, Heading, NavRow, Row, Screen, Skeleton, T, useColors } from '@/components/ui';
import { lightningSection, LightningRow } from '@/features/lightning-meetings/LightningList';
import { useLightningList } from '@/features/lightning-meetings/api';
import { v7Enabled } from '@/features/meeting-opportunities/config';
import { useProposals } from '@/features/meeting-proposals/api';
import { ProposalRow } from '@/features/meeting-proposals/ProposalRow';
import { meetingActions } from '@/features/meetings/state';
import { useApp, useData } from '@/lib/api';
import { dateLabel, meetingLabels } from '@/lib/format';
import type { Meeting } from '@/lib/types';

import { v81Enabled } from '@/features/experience-programs/contract';
import { MyProgramList } from '@/features/experience-programs/ProgramCatalog';

export default function Meetings() {
  const uid = useApp((state) => state.uid);
  const { section } = useLocalSearchParams<{ section?: string }>();
  const router = useRouter();
  const regular = useData('meetings', {}, true, 15000);
  const lightning = useLightningList(uid ?? undefined);
  const self = useData('self');
  const proposals = useProposals(v7Enabled);
  const proposalSection = v7Enabled && section === 'proposals';
  const history = section === 'history';
  const waiting = section === 'lightning';
  const currentProposals = proposals.data?.filter((item) => proposalSection
    ? ['PROPOSED', 'CONSENT_PENDING'].includes(item.status) && item.myStatus !== 'WITHDRAWN'
    : history ? ['COMPLETED', 'CANCELLED', 'EXPIRED', 'INVALIDATED'].includes(item.status) : item.status === 'CONFIRMED') ?? [];
  const list = [
    ...(!waiting && !proposalSection ? (regular.data ?? []).filter((item) => history === (Boolean(item.closedAt) || ['CLOSED', 'CANCELLED'].includes(item.status)))
      .map((item) => ({ id: item.id, time: item.startsAt ?? item.candidates[0]?.startsAt ?? '', row: <RegularRow item={item} uid={uid} /> })) : []),
    ...(proposalSection ? [] : lightning.data ?? []).filter((item) => lightningSection(item) === (history ? 'history' : waiting ? 'waiting' : 'confirmed'))
      .map((item) => ({ id: item.id, time: item.startsAt, row: <LightningRow item={item} /> })),
    ...(!waiting ? currentProposals.map((item) => ({ id: item.id, time: item.startsAt, row: <ProposalRow item={item} /> })) : []),
  ].sort((a, b) => (history ? b.time.localeCompare(a.time) : a.time.localeCompare(b.time)) || a.id.localeCompare(b.id));
  const waitingCount = lightning.data?.filter((item) => lightningSection(item) === 'waiting').length;
  const pending = proposalSection ? proposals.isPending : regular.isPending || lightning.isPending || (v7Enabled && proposals.isPending);
  const error = proposalSection ? proposals.error : regular.error ?? lightning.error ?? (v7Enabled ? proposals.error : null);
  return <Screen location={self.data?.region}>
    <Heading title={v81Enabled ? '내 일정' : '약속'} />
    {v81Enabled && !section && <MyProgramList />}
    {v81Enabled && <Heading title="친구와의 약속" />}
    <Row style={{ flexWrap: 'wrap' }}>
      <Choice label="다가오는 약속" active={!history && !waiting && !proposalSection} onPress={() => router.setParams({ section: '' })} />
      {v7Enabled && <Choice label="받은 제안과 진행 중" active={proposalSection} onPress={() => router.setParams({ section: 'proposals' })} />}
      <Choice label="지난 약속" active={history} onPress={() => router.setParams({ section: 'history' })} />
      <Choice label="번개약속 진행 상태" active={waiting} onPress={() => router.setParams({ section: 'lightning' })} />
    </Row>
    {waiting && self.data?.socialMode === 'E' && <NavRow href="/lightning-new" title="번개약속 제안" icon="zap" />}
    {waiting && <NavRow href="/friend-invites?kind=lightning" title="받은 번개약속" icon="mail" />}
    {pending && !list.length && <Skeleton />}
    {error && <ErrorText error={error} retry={() => { void regular.refetch(); void lightning.refetch(); if (v7Enabled) void proposals.refetch(); }} />}
    {list.map(({ id, row }) => <Fragment key={id}>{row}</Fragment>)}
    {!pending && !error && !list.length && <Empty icon="calendar"
      title={proposalSection ? '진행 중인 만남 제안이 없어요' : history ? '지난 약속이 없어요' : waiting ? '응답을 기다리는 번개약속이 없어요' : '다가오는 약속이 없어요'}>
      {proposalSection && <NavRow href="/meeting-opportunities" title="함께할 활동 찾기" icon="search" />}
      {!history && !waiting && !proposalSection && <NavRow href="/groups" title="내 그룹 보기" icon="users" />}
    </Empty>}
    {!history && !waiting && !proposalSection && Boolean(waitingCount) && <NavRow href="/meetings?section=lightning" icon="zap"
      title="응답을 기다리는 번개약속" subtitle={waitingCount + '건'} />}
  </Screen>;
}

function RegularRow({ item, uid }: { item: Meeting; uid: string | null }) {
  const colors = useColors();
  const router = useRouter();
  const actions = meetingActions(item, uid);
  const label = item.status === 'VOTING' ? '일정 후보 보기' : actions.canDeposit ? '참석 동의와 보증금 확인' :
    actions.checkin && item.canCheckIn ? '체크인하기' : ['REFUND_PENDING', 'UNDER_REVIEW'].includes(item.myDeposit ?? '') ?
      '처리 상태 확인' : '약속 세부 정보';
  return <Card>
    <Row style={{ flexWrap: 'wrap' }}>
      <Badge tone={item.status === 'VOTING' ? 'attention' : 'strong'} icon="calendar">{meetingLabels[item.status]}</Badge>
      <T type="caption" color={colors.textSecondary}>{item.groupName}</T>
    </Row>
    <T type="h3">{item.title}</T>
    <T color={colors.textSecondary}>{[item.startsAt && dateLabel(item.startsAt), item.place].filter(Boolean).join(' · ')}</T>
    <Button label={label} icon="arrow-right" variant="ghost" onPress={() => actions.checkin && item.canCheckIn
      ? router.push({ pathname: '/checkin', params: { id: item.id, from: 'meetings' } }) : router.push({ pathname: '/meeting/[id]', params: { id: item.id } })} />
  </Card>;
}
