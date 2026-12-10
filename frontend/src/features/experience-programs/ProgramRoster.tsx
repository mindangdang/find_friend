import { useState } from 'react';
import { Button, Card, Choice, Field, Heading, NavRow, Row, T } from '@/components/ui';
import type { RpcBody } from '@/infrastructure/supabase/contracts';
import type { ProgramCommand } from './api';
import { AcquisitionForm } from './PartnerBusiness';
import { memberLabel, paymentLabel, programId, sessionTime, type Dashboard } from './contract';

export type RosterFilter = 'all' | 'todo' | 'confirmed';
export type OperationAction = (action: ProgramCommand, fields?: RpcBody) => void;

export function pendingRoster(program: Dashboard) {
  const instructor = program.operatorRole === 'INSTRUCTOR';
  const scope = program.status === 'CLOSED' || program.status === 'COMPLETED';
  return program.roster.filter((member) => (!instructor && (
    member.state === 'APPROVAL_PENDING' || member.state === 'PAYMENT_PENDING' && member.payment !== 'COLLECTED'
    || member.payment === 'REFUND_PENDING')) || (scope && member.state === 'CONFIRMED'
    && program.sessions.some((slot) => (slot.started || slot.ended) && member.attendance[slot.id] !== 'HOST')));
}

export function ProgramRoster({ program, work, rosterFilter, setRosterFilter, apply, busy }: {
  program: Dashboard; work: Dashboard['roster']; rosterFilter: RosterFilter;
  setRosterFilter: (filter: RosterFilter) => void; apply: OperationAction; busy: boolean;
}) {
  const instructor = program.operatorRole === 'INSTRUCTOR';
  const [invitee, setInvitee] = useState('');
  const roster = rosterFilter === 'todo' ? work : rosterFilter === 'confirmed'
    ? program.roster.filter((member) => member.state === 'CONFIRMED') : program.roster;
  return <Card>
    <Heading title="신청자와 참석" />
    {!instructor && program.admission === 'INVITE' && program.status === 'RECRUITING' && <>
      <Field label="초대할 계정 ID" value={invitee} onChangeText={setInvitee} maxLength={36} autoCapitalize="none" />
      <Button label="참가 초대 보내기" busy={busy}
        disabled={!programId.safeParse(invitee.trim()).success} onPress={() => apply('ops_invite', { user: invitee.trim() })} />
    </>}
    {!instructor && program.roster.some((member) => member.state === 'EXPIRED') && <Button label="만료된 결제 자리 정리"
      variant="secondary" busy={busy} onPress={() => apply('ops_expire')} />}
    <Row style={{ flexWrap: 'wrap' }}>
      <Choice label="전체 신청자" active={rosterFilter === 'all'} onPress={() => setRosterFilter('all')} />
      <Choice label="확인 필요" active={rosterFilter === 'todo'} onPress={() => setRosterFilter('todo')} />
      <Choice label="확정 참가자" active={rosterFilter === 'confirmed'} onPress={() => setRosterFilter('confirmed')} />
    </Row>
    {roster.length === 0 && <T>이 조건에 해당하는 신청자가 없어요.</T>}
    {roster.map((member) => <ManageMember key={member.id} member={member} program={program}
      busy={busy} apply={apply} />)}
    {program.operatorRole === 'PLATFORM' && <NavRow href="/moderation" title="신고와 이의제기 검토" icon="shield" />}
  </Card>;
}

function ManageMember({ member, program, apply, busy }: { member: Dashboard['roster'][number]; program: Dashboard;
  apply: (action: ProgramCommand, fields?: RpcBody) => void; busy: boolean }) {
  const [amount, setAmount] = useState('');
  const [cancel, setCancel] = useState(false);
  const instructor = program.operatorRole === 'INSTRUCTOR';
  return <Card>
    <T type="h3">{member.nickname}</T>
    <T>{memberLabel[member.state]}{instructor ? '' : ' · ' + paymentLabel[member.payment]}</T>
    {!instructor && member.state === 'APPROVAL_PENDING' && <Row style={{ flexWrap: 'wrap' }}>
      <Button label={member.nickname + ' 신청 승인'} busy={busy} onPress={() => apply('ops_approve', { user: member.id })} />
      <Button label={member.nickname + ' 신청 거절'} variant="secondary" busy={busy} onPress={() => apply('ops_reject', { user: member.id })} />
    </Row>}
    {!instructor && member.state === 'PAYMENT_PENDING' && member.payment !== 'COLLECTED' && <>
      <Field label={member.nickname + ' 실제 입금 확인 금액'} keyboardType="number-pad" value={amount} onChangeText={setAmount} maxLength={7} />
      <Button label={member.nickname + (program.fixture ? ' 모의 결제 확인' : ' 외부 결제 확인 완료')} busy={busy} disabled={Number(amount) !== program.price}
        onPress={() => apply('ops_payment', { user: member.id, amount: Number(amount) })} />
    </>}
    {!instructor && member.payment === 'REFUND_PENDING' && <Button label={member.nickname + (program.fixture ? ' 모의 환불 완료' : ' 외부 환불 확인 완료')} busy={busy}
      onPress={() => apply('ops_refund', { user: member.id })} />}
    {member.state === 'CONFIRMED' && ['CLOSED', 'COMPLETED'].includes(program.status) && program.sessions.map((session) =>
      <Row key={session.id} style={{ flexWrap: 'wrap' }}>
        <T>{sessionTime(session.startsAt)}</T>
        <Button label={member.nickname + (member.attendance[session.id] === 'HOST' ? ' 참석 확인 철회' : ' 참석 확인')}
          variant="secondary" busy={busy} onPress={() => apply(member.attendance[session.id] === 'HOST' ? 'ops_unattend' : 'ops_attend',
            { user: member.id, session: session.id })} />
      </Row>)}
    {!instructor && program.partnerId ? <AcquisitionForm partner={program.partnerId} cohort={program.id} user={member.id} /> : null}
    {!instructor && !['CANCELLED', 'EXPIRED', 'REJECTED'].includes(member.state) && <Button label={cancel ? member.nickname + ' 참가 취소 확정' : '참가 취소'}
      variant="ghost" busy={busy} onPress={() => { if (cancel) { apply('ops_cancel_member', { user: member.id }); setCancel(false); } else setCancel(true); }} />}
  </Card>;
}
