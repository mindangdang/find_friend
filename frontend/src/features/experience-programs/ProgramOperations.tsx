import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Badge, Button, Card, Choice, Empty, ErrorText, Field, Heading, NavRow, Row, Screen, Skeleton, T } from '@/components/ui';
import type { RpcBody } from '@/infrastructure/supabase/contracts';
import { mockMode } from '@/lib/config';
import { useOperationDetail, useProgramCommand, useProgramOperations, type ProgramCommand } from './api';
import { ActivityField, localSchedule, ScheduleField, scheduleInput } from './ProgramFields';
import { experienceHref, memberLabel, money, paymentLabel, programId, sessionTime, type Dashboard, type Program } from './contract';

const opsHref = (id: string) => ({ pathname: '/experience-operations/[id]' as const, params: { id } });

export function OperationList() {
  const list = useProgramOperations();
  const [create, setCreate] = useState(false);
  return <Screen back pageWidth={840}>
    <Heading title="프로그램 운영" />
    <Button label={create ? '작성 닫기' : '프로그램 만들기'} icon="plus" variant="secondary" onPress={() => setCreate(!create)} />
    {create && <ProgramEditor existing={list.data ?? []} />}
    {list.isPending && <Skeleton />}
    <ErrorText error={list.error} retry={() => void list.refetch()} />
    {list.data?.map((item) => <NavRow key={item.id} href={opsHref(item.id)} title={item.title} icon="calendar"
      subtitle={(item.fixture ? '개발용 예시 · ' : '') + statusLabel[item.status]} />)}
  </Screen>;
}

const statusLabel: Record<Program['status'], string> = {
  DRAFT: '작성 중', RECRUITING: '모집 중', CLOSED: '모집 마감', COMPLETED: '체험 완료', CANCELLED: '운영 취소',
};
const contentFields = [
  ['title', '프로그램 이름', 80], ['description', '활동 내용과 성취', 2000], ['region', '생활권', 60],
  ['instructor', '강사', 80], ['host', '현장 진행자', 80], ['venue', '장소', 140], ['difficulty', '난이도', 80],
  ['requirements', '참여 조건', 350], ['policy', '취소와 환불 정책', 500], ['safety', '안전 안내', 500],
] as const;

function ProgramEditor({ initial, existing = [] }: { initial?: Dashboard; existing?: Program[] }) {
  const [copy, setCopy] = useState(() => Object.fromEntries(contentFields.map(([key]) => [key, initial?.[key] ?? ''])));
  const [activity, setActivity] = useState(initial?.activity ?? '');
  const [price, setPrice] = useState(String(initial?.price ?? 0));
  const [minimum, setMinimum] = useState(String(initial?.minimum ?? 1));
  const [capacity, setCapacity] = useState(String(initial?.capacity ?? 8));
  const [paymentNotice, setPayment] = useState(initial?.paymentNotice ?? '');
  const [opens, setOpens] = useState(initial ? scheduleInput(initial.opensAt) : '');
  const [closes, setCloses] = useState(initial ? scheduleInput(initial.closesAt) : '');
  const [source, setSource] = useState<string>();
  const [experiment, setExperiment] = useState<'A' | 'B' | 'C'>('C');
  const fixture = mockMode;
  const submit = useProgramCommand();
  const start = localSchedule(opens);
  const end = localSchedule(closes);
  const ready = activity && start && end && start < end && /^\d+$/.test(price) && Number(price) <= 2_000_000
    && /^\d+$/.test(capacity) && /^\d+$/.test(minimum) && Number(minimum) >= 1 && Number(capacity) >= Number(minimum)
    && Number(capacity) <= 30 && (Number(price) === 0 || paymentNotice.trim().length >= 2)
    && contentFields.every(([key]) => copy[key]?.trim().length >= (key === 'description' ? 5 : 2));
  return <Card>
    <Heading title={initial ? '참가 조건 수정' : '새 프로그램'} />
    {initial ? <T>공개한 조건을 바꾸면 참가자가 다시 동의해야 합니다. 결제 확인 금액은 환불 확인 대기로 전환됩니다.</T> : <>
      <ActivityField label="프로그램 활동" value={activity} onChange={setActivity} />
      <T type="h3">후속 반의 출발 체험</T>
      <Row style={{ flexWrap: 'wrap' }}>
        <Choice label="새 체험으로 운영" active={!source} onPress={() => setSource(undefined)} />
        {existing.filter((p) => p.kind === 'TRIAL' && ['CLOSED', 'COMPLETED'].includes(p.status) && p.fixture === fixture).map((p) =>
          <Choice key={p.id} label={p.title + ' 후속 반'} active={source === p.id} onPress={() => setSource(p.id)} />)}
      </Row>
      {!source && <Row style={{ flexWrap: 'wrap' }}>
        {(['A', 'B', 'C'] as const).map((arm) => <Choice key={arm} label={'운영 실험 ' + arm}
          active={experiment === arm} onPress={() => setExperiment(arm)} />)}
      </Row>}
      {fixture && <Badge tone="warning">개발용 예시</Badge>}
    </>}
    {contentFields.map(([key, label, max]) => <Field key={key} label={label} value={copy[key]} maxLength={max}
      multiline={max > 80} onChangeText={(text) => setCopy((previous) => ({ ...previous, [key]: text }))} />)}
    <ScheduleField label="모집 시작" value={opens} onChange={setOpens} />
    <ScheduleField label="모집 마감" value={closes} onChange={setCloses} />
    <Field label="참가비 (원)" keyboardType="number-pad" value={price} onChangeText={setPrice} maxLength={7} />
    <Field label="최소 인원" keyboardType="number-pad" value={minimum} onChangeText={setMinimum} maxLength={2} />
    <Field label="정원" keyboardType="number-pad" value={capacity} onChangeText={setCapacity} maxLength={2} />
    {Number(price) > 0 && <Field label="승인된 외부 결제 안내" multiline value={paymentNotice} onChangeText={setPayment} maxLength={500} />}
    <Button label={initial ? '변경된 운영 조건 저장' : '프로그램 초안 저장'} busy={submit.isPending} disabled={!ready} onPress={() =>
      submit.mutate({ action: initial ? 'ops_update' : 'ops_create', body: { ...copy, activity, price: Number(price), minimum: Number(minimum),
        capacity: Number(capacity), opensAt: start, closesAt: end, paymentNotice,
        ...(initial ? { id: initial.id, version: initial.version } : { source, experiment, fixture }) } }, {
        onSuccess: (data) => { if (!initial && typeof data === 'object' && 'title' in data) router.replace(opsHref(data.id)); },
      })} />
    {submit.isSuccess && initial && <T accessibilityLiveRegion="polite">운영 조건을 저장했어요.</T>}
    <ErrorText error={submit.error} />
  </Card>;
}

export function OperationDetails() {
  const { id = '' } = useLocalSearchParams<{ id?: string }>();
  const query = useOperationDetail(id);
  if (!programId.safeParse(id).success || query.data === null) return <Screen back pageWidth={850}>
    <Empty title="프로그램을 찾을 수 없어요" icon="calendar" />
  </Screen>;
  return <Screen back pageWidth={850}>
    {query.isPending && <Skeleton />}
    <ErrorText error={query.error} retry={() => void query.refetch()} />
    {query.data && <Manage key={id} program={query.data} />}
  </Screen>;
}

function Manage({ program }: { program: Dashboard }) {
  const [editor, setEditor] = useState(false);
  const [actionToConfirm, setConfirm] = useState<ProgramCommand>();
  const [selected, setSelected] = useState<string[]>([]);
  const [announcement, setAnnouncement] = useState(program.announcement);
  const [cost, setCost] = useState(String(program.cost));
  const command = useProgramCommand();
  const apply = (action: ProgramCommand, fields: RpcBody = {}) => command.mutate({
    action, body: { id: program.id, version: program.version, ...fields },
  }, { onSuccess: () => { setConfirm(undefined); if (action === 'ops_offer') setSelected([]); } });
  const editable = program.status === 'DRAFT' || program.status === 'RECRUITING';
  return <>
    <Heading title={program.title} subtitle={statusLabel[program.status] + ' · 운영 실험 ' + program.experiment} />
    <Row style={{ flexWrap: 'wrap' }}>
      {program.fixture && <Badge tone="warning">개발용 예시</Badge>}
      {editable && <Button label={editor ? '조건 수정 닫기' : '참가 조건 수정'} variant="secondary" onPress={() => setEditor(!editor)} />}
      {program.kind === 'TRIAL' && program.status !== 'DRAFT' && <NavRow href={experienceHref(program.id)} title="공개 페이지" icon="arrow-right" />}
    </Row>
    {editor && editable && <ProgramEditor key={program.version} initial={program} />}
    <Card>
      <Heading title="회차와 모집 상태" />
      {program.sessions.map((session) => <SessionEditor key={session.id + ':' + program.version} program={program} session={session} editable={editable} />)}
      {editable && (program.kind === 'SEASON' || program.sessions.length === 0) && <SessionEditor program={program} editable />}
      <Row style={{ flexWrap: 'wrap' }}>
        {program.status === 'DRAFT' && <Button label="모집 시작" busy={command.isPending} onPress={() => apply('ops_publish')} />}
        {program.status === 'RECRUITING' && <Button label="모집 마감" busy={command.isPending} onPress={() => setConfirm('ops_close')} />}
        {program.status === 'CLOSED' && <Button label="운영 완료" busy={command.isPending} onPress={() => apply('ops_complete')} />}
        {['DRAFT', 'RECRUITING', 'CLOSED'].includes(program.status) && <Button label="프로그램 취소" variant="danger" onPress={() => setConfirm('ops_cancel_cohort')} />}
      </Row>
      {actionToConfirm && <Card><T>{actionToConfirm === 'ops_close' ? '미확정 신청을 종료하고 확정 참가자와 진행합니다.'
        : '신청을 취소하고 결제 확인된 금액을 환불 확인 대기로 전환합니다.'}</T>
        <Button label="운영 변경 확정" busy={command.isPending} onPress={() => apply(actionToConfirm)} />
        <Button label="돌아가기" variant="ghost" onPress={() => setConfirm(undefined)} />
      </Card>}
    </Card>
    {program.kind === 'SEASON' && <Card>
      <Heading title="후속 활동 희망과 반 편성" subtitle="공동 참여는 상호 선택이 확인된 쌍만 표시돼요." />
      {program.demand.length === 0 && <T>등록된 후속 활동 희망이 없어요.</T>}
      {program.demand.map((person) => <Card key={person.id}>
        <Choice label={person.nickname + ' 반 제안 대상'} active={selected.includes(person.id)} onPress={() =>
          setSelected((current) => current.includes(person.id) ? current.filter((id) => id !== person.id) : [...current, person.id])} />
        <T>{person.region ?? ''} · {person.activity} · 최대 {money(person.budget)}</T>
        <T>{sessionTime(person.from)} ~ {sessionTime(person.to)}</T>
        {Boolean(person.partner) && <T>{person.mode === 'REQUIRED' ? '필수' : '선호'} · {program.demand.find((p) => p.id === person.partner)?.nickname ?? '상호 선택 참가자'}</T>}
        {!person.partner && person.mode === 'REQUIRED' && <T>필수 공동 참여 조건 미충족</T>}
      </Card>)}
      {program.status === 'RECRUITING' && <Button label="선택한 사람에게 반 제안" busy={command.isPending}
        disabled={!selected.length} onPress={() => apply('ops_offer', { users: selected })} />}
    </Card>}
    <Card>
      <Heading title="신청자와 참석" />
      {program.roster.some((member) => member.state === 'EXPIRED') && <Button label="만료된 결제 자리 정리"
        variant="secondary" busy={command.isPending} onPress={() => apply('ops_expire')} />}
      {program.roster.length === 0 && <T>등록된 신청자가 없어요.</T>}
      {program.roster.map((member) => <ManageMember key={member.id} member={member} program={program}
        busy={command.isPending} apply={apply} />)}
      <NavRow href="/moderation" title="신고와 이의제기 검토" icon="shield" />
    </Card>
    <Card>
      <Heading title="공지와 운영 비용" />
      <Field label="프로그램 공지" multiline value={announcement} onChangeText={setAnnouncement} maxLength={500} />
      <Field label="직접 운영비 합계 (원)" keyboardType="number-pad" value={cost} onChangeText={setCost} maxLength={9} />
      <Button label="공지와 비용 저장" busy={command.isPending} disabled={!/^\d+$/.test(cost) || Number(cost) > 100_000_000}
        onPress={() => apply('ops_announce', { announcement, cost: Number(cost) })} />
    </Card>
    <Card>
      <Heading title="프로그램 결과와 운영 기록" />
      <T>신청 기록 {program.metrics.members}명 · 결제 확인 {program.metrics.paid}명 · 진행자 참석 확인 {program.metrics.attended}명</T>
      <T>결제 확인 후 참석 {program.metrics.paidAndAttended}명 · 후속 반 결제 확인 {program.metrics.paidFollowup}명</T>
      <T>만족도 응답 {program.metrics.feedback}건 · 활동 {program.metrics.activityScore ?? '미집계'} · 집단 {program.metrics.groupScore ?? '미집계'}</T>
      <T>혼자여도 참여 응답 {program.metrics.wouldReturnAlone}건 · 독립 참여 재신청 {program.metrics.independentRetries}명</T>
      <T>수납 {program.metrics.collectedAmount.toLocaleString('ko-KR')}원 · 환불 {program.metrics.refundedAmount.toLocaleString('ko-KR')}원</T>
      <T>{program.fixture ? '모의' : '운영'} 직접 공헌이익 {program.metrics.net.toLocaleString('ko-KR')}원</T>
      {program.audit.slice(0, 8).map((entry, index) => <T key={entry.at + ':' + index} type="small">{sessionTime(entry.at)} · {entry.event}</T>)}
    </Card>
    {command.isSuccess && <T accessibilityLiveRegion="polite">운영 내용을 저장했어요.</T>}
    <ErrorText error={command.error} />
  </>;
}

function SessionEditor({ program, session, editable }: { program: Dashboard; session?: Dashboard['sessions'][number]; editable: boolean }) {
  const [editing, setEditing] = useState(!session);
  const [from, setFrom] = useState(session ? scheduleInput(session.startsAt) : '');
  const [to, setTo] = useState(session ? scheduleInput(session.endsAt) : '');
  const [agenda, setAgenda] = useState(session?.agenda ?? '');
  const submit = useProgramCommand();
  return <Card>
    {session && <T>{sessionTime(session.startsAt)} · {session.agenda}</T>}
    {editable && session && <Button label={editing ? '회차 수정 닫기' : '회차 수정'} variant="secondary" onPress={() => setEditing(!editing)} />}
    {editable && editing && <>
      <ScheduleField label="회차 시작" value={from} onChange={setFrom} />
      <ScheduleField label="회차 종료" value={to} onChange={setTo} />
      <Field label="회차 활동 내용" value={agenda} onChangeText={setAgenda} maxLength={350} />
      <Button label={session ? '회차 변경 저장' : '회차 일정 추가'} busy={submit.isPending}
        disabled={!localSchedule(from) || !localSchedule(to) || localSchedule(from) >= localSchedule(to) || agenda.trim().length < 2}
        onPress={() => submit.mutate({ action: 'ops_session', body: { id: program.id, version: program.version, session: session?.id,
          startsAt: localSchedule(from), endsAt: localSchedule(to), agenda } }, {
          onSuccess: () => { if (!session) { setFrom(''); setTo(''); setAgenda(''); } else setEditing(false); },
        })} />
      <ErrorText error={submit.error} />
    </>}
  </Card>;
}

function ManageMember({ member, program, apply, busy }: { member: Dashboard['roster'][number]; program: Dashboard;
  apply: (action: ProgramCommand, fields?: RpcBody) => void; busy: boolean }) {
  const [amount, setAmount] = useState('');
  const [cancel, setCancel] = useState(false);
  return <Card>
    <T type="h3">{member.nickname}</T>
    <T>{memberLabel[member.state]} · {paymentLabel[member.payment]}</T>
    {member.state === 'PAYMENT_PENDING' && member.payment !== 'COLLECTED' && <>
      <Field label={member.nickname + ' 실제 입금 확인 금액'} keyboardType="number-pad" value={amount} onChangeText={setAmount} maxLength={7} />
      <Button label={member.nickname + (program.fixture ? ' 모의 결제 확인' : ' 외부 결제 확인 완료')} busy={busy} disabled={Number(amount) !== program.price}
        onPress={() => apply('ops_payment', { user: member.id, amount: Number(amount) })} />
    </>}
    {member.payment === 'REFUND_PENDING' && <Button label={member.nickname + (program.fixture ? ' 모의 환불 완료' : ' 외부 환불 확인 완료')} busy={busy}
      onPress={() => apply('ops_refund', { user: member.id })} />}
    {member.state === 'CONFIRMED' && ['CLOSED', 'COMPLETED'].includes(program.status) && program.sessions.map((session) =>
      <Row key={session.id} style={{ flexWrap: 'wrap' }}>
        <T>{sessionTime(session.startsAt)}</T>
        <Button label={member.nickname + (member.attendance[session.id] === 'HOST' ? ' 참석 확인 철회' : ' 참석 확인')}
          variant="secondary" busy={busy} onPress={() => apply(member.attendance[session.id] === 'HOST' ? 'ops_unattend' : 'ops_attend',
            { user: member.id, session: session.id })} />
      </Row>)}
    {!['CANCELLED', 'EXPIRED'].includes(member.state) && <Button label={cancel ? member.nickname + ' 참가 취소 확정' : '참가 취소'}
      variant="ghost" busy={busy} onPress={() => { if (cancel) { apply('ops_cancel_member', { user: member.id }); setCancel(false); } else setCancel(true); }} />}
  </Card>;
}
