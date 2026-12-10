import { useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { Avatar } from '@/components/photos';
import { Badge, Button, Choice, Heading, NavRow, Row, T, useColors } from '@/components/ui';
import type { useActivityFacts } from '@/features/activity-connections/api';
import { ProgramReport } from '@/features/activity-connections/ProgramReport';
import { ParticipantBoard } from '@/features/activity-connections/ParticipantBoard';
import { DiscoveryPreview } from '@/features/people-discovery/DiscoveryPreview';
import { peopleHref } from '@/features/people-discovery/api';
import type { useProgramCommand, useProgramSummary, ProgramCommand } from './api';
import { memberLabel, paymentLabel, sessionTime, type ProgramDetail as Detail } from './contract';
import { CommunityPreview } from './ExperienceConnections';

type ProgramAction = (name: ProgramCommand, extra?: Record<string, unknown>) => void;

export function MembershipPanel({ program, busy, action, membership: m, refundPending }: {
  program: Detail; busy: boolean; action: ProgramAction; membership: NonNullable<Detail['membership']>; refundPending: boolean;
}) {
  const [profileSettings, setProfileSettings] = useState(false);
  const [cancel, setCancel] = useState(false);
  return <Section>
    <Heading title={memberLabel[m.state]} />
    {m.payment !== 'NONE' && <T>{program.fixture ? '모의 ' : ''}{paymentLabel[m.payment]}</T>}
    {refundPending && <T>환불 확인이 끝나면 다시 신청할 수 있어요.</T>}
    {m.state === 'APPROVAL_PENDING' && <T>운영자가 신청을 검토하고 있어요. 승인되면 다음 단계를 알려드려요.</T>}
    {['REJECTED', 'CANCELLED', 'EXPIRED'].includes(m.state) &&
      <NavRow href="/experiences" title="다른 프로그램 둘러보기" icon="compass" />}
    {m.state === 'PAYMENT_PENDING' && m.payment !== 'COLLECTED' &&
      <T>{program.paymentNotice} {m.holdUntil && '예약 기한 ' + sessionTime(m.holdUntil)}</T>}
    {m.dependency === false && <T>공동 참여 조건을 확인하고 있어요. 참여가 어려우면 다른 체험을 둘러볼 수 있어요.</T>}
    {m.state === 'CANCELLED' && m.payment !== 'REFUND_PENDING' && m.dependency !== null && program.kind === 'SEASON' &&
      <Button label="상대와 별개로 이 반에 신청" variant="secondary" busy={busy} onPress={() => action('independent')} />}
    {m.state === 'CONFIRMED' && <>
      <Button label={profileSettings ? '프로필 공개 설정 접기' : '프로필 공개 설정'} variant="ghost" compact
        onPress={() => setProfileSettings(!profileSettings)} />
      {profileSettings && <>
        <T type="small">이 프로그램에서 닉네임, 사진과 소개를 다른 가입자에게 공개할 수 있어요.</T>
        <Button label={m.preview ? '내 프로필 공개 철회' : '이 프로그램에 내 프로필 공개'} variant="secondary"
          busy={busy} onPress={() => action('preview', { enabled: !m.preview })} />
        {m.preview && <DiscoveryPreview id={program.id} scope="program" open={program.available} />}
      </>}
    </>}
    {!['CANCELLED', 'EXPIRED', 'REJECTED'].includes(m.state) && (cancel ? <>
      <T>취소하면 자리를 반납합니다. 결제 확인된 금액은 환불 확인 대기로 바뀝니다.</T>
      <Button label="참가 취소 확정" variant="danger" busy={busy}
        onPress={() => { action('cancel'); setCancel(false); }} />
      <Button label="신청 유지" variant="ghost" onPress={() => setCancel(false)} />
    </> : <Button label="참가 취소" variant="ghost" onPress={() => setCancel(true)} />)}
  </Section>;
}

export function ParticipationSummary({ id, active, mayApply, summary }: {
  id: string; active: boolean; mayApply: boolean; summary: ReturnType<typeof useProgramSummary>['data'];
}) {
  const colors = useColors();
  return <Section>
    <ParticipantBoard scope="program" id={id} active={active} available={mayApply} />
    {summary && <>
      <T type="h3" accessibilityRole="header">참가 현황</T>
      <T type="h3">최근 30일 실제 활동 {summary.active30}명</T>
      <T>이번 기수 참가 확정 {summary.confirmed}명</T>
      <T type="caption" color={colors.textSecondary}>활동 회원은 최근 30일간 운영자가 참석을 확인한 현재 등록 회원이에요.</T>
      <T type="small" color={colors.textSecondary}>현재 등록 {summary.currentMembers}명 · 미확정 신청 {summary.applicants}명</T>
      <T type="small" color={colors.textSecondary}>진행자가 참석을 확인한 사람 {summary.attended}명 · 실제 참석 {summary.attendedBookings}건 / 유효 확정 예약 {summary.endedBookings}건</T>
    </>}
  </Section>;
}

export function ProgramSchedule({ program, active, dayPlan, current, activity, change }: {
  program: Detail; active: boolean; dayPlan?: Detail['sessions'][number]; current?: Detail['sessions'][number];
  activity?: NonNullable<ReturnType<typeof useActivityFacts>['data']>[number]; change: ReturnType<typeof useProgramCommand>;
}) {
  const colors = useColors();
  const m = program.membership;
  return <Section>
    <CommunityPreview cohort={program.id} />
    {active && !dayPlan && (program.available || m?.state === 'CONFIRMED') && <ProgramReport cohort={program.id} />}
    <Heading title="일정과 장소" />
    {program.sessions.length > 1 && <>
      <T>등록 일정 {program.sessions.length}회{activity?.repeat ? ' · 같은 기수에 두 번 이상 참석 ' + activity.repeat + '명' : ''}</T>
      {activity?.nextConfirmed != null && <T type="small">다음 일정의 참가 확정 명단 {activity.nextConfirmed}명</T>}
    </>}
    <T>{program.venue}</T>
    <T color={colors.textSecondary}>강사 {program.instructor} · 진행 {program.host}</T>
    {program.sessions.map((slot) => <View key={slot.id} style={[styles.session, { borderColor: colors.border }]}>
      <T type="h3">{sessionTime(slot.startsAt)}</T>
      <T>{slot.agenda} · {Math.round((Date.parse(slot.endsAt) - Date.parse(slot.startsAt)) / 60000)}분</T>
      {slot.attendance && <Badge tone="success">{slot.attendance === 'HOST' ? '진행자 참석 확인' : '내가 요청한 참석'}</Badge>}
      {m?.state === 'CONFIRMED' && !slot.attendance && slot.checkInOpen && slot.id !== current?.id &&
        <Button label="도착했어요" variant="secondary" busy={change.isPending}
          onPress={() => change.mutate({ action: 'self_attendance', body: { id: slot.id } })} />}
      {slot.attendance === 'HOST' && slot.ended && <NavRow href={sessionHref(slot.id)}
        title="이 회차 마무리" icon="edit-3" />}
    </View>)}
  </Section>;
}

export function BeforeParticipation({ program, busy, action }: { program: Detail; busy: boolean; action: ProgramAction }) {
  const [beforeChoice, setBeforeChoice] = useState(false);
  const m = program.membership;
  return <Section>
    <Row><Choice label={beforeChoice ? '사전 선택 접기' : '참가자 간 사전 선택'} active={beforeChoice}
      icon={beforeChoice ? 'chevron-up' : 'chevron-down'} onPress={() => setBeforeChoice(!beforeChoice)} /></Row>
    {beforeChoice && program.people.map((person) => <View key={person.id} style={{ gap: 7 }}>
        <Row><Avatar path={person.photo} name={person.nickname} size={46} />
          <View style={{ flex: 1 }}><T type="h3">{person.nickname}</T>{Boolean(person.bio) && <T>{person.bio}</T>}</View>
        </Row>
        {person.mutual && <Badge tone="success">서로 함께하고 싶어요</Badge>}
        {m?.state === 'CONFIRMED' && m.preview && program.kind === 'TRIAL' && program.status === 'RECRUITING' &&
          <Button label={person.nickname + (person.selected ? ' 선택 취소' : ' 함께하고 싶어요')}
            variant="secondary" busy={busy} onPress={() => action('before_choice', { peer: person.id, enabled: !person.selected })} />}
        <NavRow href={peopleHref('program', program.id, person.id)} title={person.nickname + '님과 알아가기'} icon="users" />
        {person.mutual && m?.preview && <T>이 체험은 각자 신청할 수 있어요. 두 사람의 참가가 각각 확정되면 같은 체험에 참여해요.</T>}
    </View>)}
  </Section>;
}

export function sessionHref(id: string, mode?: 'live' | 'recall') {
  return { pathname: '/experience-session/[id]' as const, params: { id, mode } };
}

export function Section({ children }: { children: ReactNode }) {
  const colors = useColors();
  return <View style={[styles.section, { borderColor: colors.border }]}>{children}</View>;
}

const styles = StyleSheet.create({
  section: { borderTopWidth: 1, paddingTop: 16, gap: 10 },
  session: { borderTopWidth: 1, paddingTop: 10, gap: 6 },
});
