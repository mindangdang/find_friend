import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { Badge, Busy, Button, Card, Choice, colors, Empty, ErrorText, Heading, Icon, Row, Screen, T } from '@/components/ui';
import { useApp, useCommand, useData } from '@/lib/api';
import { mockMode } from '@/lib/config';
import { dateLabel, depositLabels, meetingLabels, participantLabels, won } from '@/lib/format';
import type { Meeting } from '@/lib/types';

export default function MeetingDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const result = useData<Meeting | null>('meeting', { id }, Boolean(id), 10000);
  const update = useCommand();
  const uid = useApp((state) => state.uid);
  const [confirm, setConfirm] = useState<'meeting' | 'attendance'>();
  if (result.isPending) return <Screen back><Busy /></Screen>;
  if (result.error) return <Screen back><ErrorText error={result.error} retry={() => void result.refetch()} /></Screen>;
  if (!result.data) return <Screen back><Empty title="열 수 없는 약속이에요" /></Screen>;
  const m = result.data;
  const me = m.participants.find((person) => person.id === uid);
  const actionable = ['FUNDING','CONFIRMED'].includes(m.status) && !m.canCheckIn;
  const preMeeting = ['VOTING','FUNDING','CONFIRMED'].includes(m.status) && !m.canCheckIn;
  const mutate = (action: string, body: Record<string, unknown> = {}) =>
    update.mutate({ action, body: { ...body, meetingId: id } }, { onSuccess: () => setConfirm(undefined) });
  return <Screen back>
    <Heading title={m.title} subtitle={m.groupName} />
    <Card>
      <Badge tone={m.status === 'VOTING' ? 'warm' : 'green'} icon="calendar">{meetingLabels[m.status]}</Badge>
      <Row><Icon name="clock" size={17} /><T>{dateLabel(m.startsAt)}</T></Row>
      <Row><Icon name="map-pin" size={17} /><T type="h3">{m.place}</T></Row>
      <T color={colors.muted}>{m.address}</T>
    </Card>
    {m.status === 'VOTING' && <Card><T type="h3">가능한 일정에 투표</T>
      {m.candidates.map((candidate) => <View key={candidate.id} style={{ gap: 7, paddingVertical: 6, borderBottomColor: colors.border, borderBottomWidth: 1 }}>
        <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <View><T>{dateLabel(candidate.startsAt)}</T><T type="caption" color={colors.muted}>{candidate.votes}명 선택</T></View>
          <Choice label={candidate.voted ? '선택됨' : '투표'} active={candidate.voted}
            onPress={() => { if (!update.isPending) mutate('vote', { candidateId: candidate.id, remove: candidate.voted }); }} />
        </Row>
        {m.proposer === uid && candidate.votes >= 3 && <Button label="이 일정으로 참석 받기" icon="check" compact disabled={update.isPending}
          onPress={() => mutate('select_candidate', { candidateId: candidate.id })} />}
      </View>)}
    </Card>}
    {m.status !== 'VOTING' && <Card>
      <T type="h3">내 참석과 보증금</T>
      <Row style={{ flexWrap: 'wrap' }}><Badge tone="neutral">{won(m.amount)}</Badge>{m.myDeposit && <Badge>{depositLabels[m.myDeposit]}</Badge>}</Row>
      {me && <T color={colors.muted}>{participantLabels[me.state]}</T>}
      {actionable && !me && <Button label="참석 신청" icon="check" busy={update.isPending} onPress={() => mutate('attend')} />}
      {actionable && (m.myDeposit === 'UNPAID' || m.myDeposit === 'FAILED') && <Button label="보증금 예치하기" icon="shield"
        onPress={() => router.push({ pathname: '/payment', params: { id } })} />}
      {actionable && me?.state === 'ATTENDING' && <Button label={confirm === 'attendance' ? '참석 취소 확인' : '참석 취소'} icon="x" variant="ghost" disabled={update.isPending}
        onPress={() => confirm === 'attendance' ? mutate('cancel_attendance') : setConfirm('attendance')} />}
      {(m.status === 'CONFIRMED' || m.status === 'VERIFIED') && m.myDeposit === 'HELD' && !m.closedAt && <>
        <Button label="GPS 체크인" icon="map-pin" disabled={!m.canCheckIn} onPress={() => router.push({ pathname: '/checkin', params: { id } })} />
        {!m.canCheckIn && <T type="caption" color={colors.muted}>약속 시간이 가까워지면 체크인이 열려요.</T>}
        {mockMode && !m.canCheckIn && <Button label="개발용 · 약속 시간으로 이동" variant="ghost" compact busy={update.isPending} onPress={() => mutate('clock')} />}
      </>}
      {m.myDeposit === 'UNDER_REVIEW' && <Button label="보증금 이의제기" variant="secondary" icon="file-text"
        onPress={() => router.push({ pathname: '/dispute', params: { id, version: String(m.version) } })} />}
    </Card>}
    {m.participants.length > 0 && <Card>
      <T type="h3">참석자 {m.participants.length}명</T>
      {m.participants.map((person) => <Row key={person.id} style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <T>{person.name}{person.id === uid ? ' (나)' : ''}</T><Badge tone={person.state === 'REVIEW' ? 'warm' : 'neutral'}>{participantLabels[person.state]}</Badge>
      </Row>)}
    </Card>}
    <ErrorText error={update.error} />
    {m.proposer === uid && preMeeting && <Card>
      <Button label="일정 또는 장소 변경" variant="ghost" icon="edit-2" onPress={() => router.push({ pathname: '/propose', params: { groupId: m.groupId, meetingId: id } })} />
      <Button label={confirm === 'meeting' ? '약속 취소 확인' : '약속 취소'} variant="danger" icon="x" disabled={update.isPending}
        onPress={() => confirm === 'meeting' ? mutate('cancel_meeting') : setConfirm('meeting')} />
    </Card>}
    {confirm && <Button label="취소하지 않기" variant="ghost" onPress={() => setConfirm(undefined)} />}
  </Screen>;
}
