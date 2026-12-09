import { useProgramGroupCounts } from '@/features/friend-groups/api';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Badge, Button, Card, Choice, Empty, ErrorText, Field, Heading, NavRow, Row, Screen, Skeleton, T } from '@/components/ui';
import type { RpcBody } from '@/infrastructure/supabase/contracts';
import { useData } from '@/lib/api';
import { mockMode } from '@/lib/config';
import { useOperationDetail, useProgramCommand, useProgramOperations, type ProgramCommand } from './api';
import { ActivityField, localSchedule, ScheduleField, scheduleInput } from './ProgramFields';
import { usePartners, type Partner } from './partner-api';
import { OperatorQuality } from './ExperienceConnections';
import { AcquisitionForm } from './PartnerBusiness';
import { ProgramCopyDraft } from './ProgramCopyDraft';
import { ProgramExchangeEditor } from './ProgramExchange';
import { admissionLabel, admissions, formatLabel, formats, experienceHref, memberLabel, money, paymentLabel, programId, sessionTime, type Dashboard, type Program } from './contract';

const opsHref = (id: string) => ({ pathname: '/experience-operations/[id]' as const, params: { id } });

export function OperationList() {
  const params = useLocalSearchParams<{ partner?: string; activity?: string }>();
  const list = useProgramOperations();
  const self = useData('self');
  const partnerList = usePartners();
  const partners = partnerList.data?.filter((item) => item.status==='APPROVED' && item.role && item.role!=='INSTRUCTOR') ?? [];
  const platform = self.data?.admin === true;
  const [create, setCreate] = useState(Boolean(params.activity));
  return <Screen back pageWidth={840}>
    <Heading title="프로그램 운영" />
    {(platform || partners.length > 0) && <Button label={create ? '작성 닫기' : '프로그램 만들기'} icon="plus" variant="secondary" onPress={() => setCreate(!create)} />}
    {create && (platform || partners.length > 0) && <ProgramEditor existing={list.data ?? []} partners={partners} platform={platform}
      suggestedActivity={params.activity} suggestedPartner={partners.find((item) => item.id === params.partner)} />}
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
const contentExamples: Partial<Record<typeof contentFields[number][0], string>> = {
  description: '어떤 순서로 진행되고 어디에서 대화하거나 협업하나요? 정기적으로 참여하면 무엇을 경험할 수 있나요?',
  venue: '처음 온 참가자도 찾을 수 있는 공개 장소 이름을 적어 주세요.',
  requirements: '초보자 참여 여부와 준비물을 알려 주세요.',
};

function ProgramEditor({ initial, template, existing = [], partners = [], platform = false, suggestedActivity, suggestedPartner }: {
  initial?: Dashboard; template?: Dashboard; existing?: Program[]; partners?: Partner[]; platform?: boolean; suggestedActivity?: string; suggestedPartner?: Partner;
}) {
  const base = initial ?? template;
  const [copy, setCopy] = useState(() => Object.fromEntries(contentFields.map(([key]) => [key, base?.[key] ?? (key === 'region' ? suggestedPartner?.region ?? '' : '')])));
  const [activity, setActivity] = useState(base?.activity ?? suggestedActivity ?? '');
  const [price, setPrice] = useState(String(base?.price ?? 0));
  const [minimum, setMinimum] = useState(String(base?.minimum ?? 1));
  const [capacity, setCapacity] = useState(String(base?.capacity ?? 8));
  const [additionalCosts, setAdditionalCosts] = useState(base?.additionalCosts ?? '');
  const [paymentNotice, setPayment] = useState(base?.paymentNotice ?? '');
  const [opens, setOpens] = useState(initial ? scheduleInput(initial.opensAt) : '');
  const [closes, setCloses] = useState(initial ? scheduleInput(initial.closesAt) : '');
  const [source, setSource] = useState<string>();
  const [partner, setPartner] = useState<string | undefined>(template?.partnerId ?? suggestedPartner?.id ?? (platform ? undefined : partners[0]?.id));
  const [format, setFormat] = useState<typeof formats[number]>(template?.format === 'FOLLOWUP' ? 'NEW_COHORT' : template?.format ?? 'TRIAL');
  const [admission, setAdmission] = useState<typeof admissions[number]>();
  const effectiveAdmission = source ? 'AFTER_TRIAL' : admission ?? (Number(price) ? 'PAYMENT' : 'IMMEDIATE');
  const admissionValid = (effectiveAdmission !== 'IMMEDIATE' || Number(price) === 0)
    && (!['PAYMENT', 'APPROVAL_PAYMENT'].includes(effectiveAdmission) || Number(price) > 0)
    && (format !== 'FOLLOWUP' || Boolean(source));
  const [preview, setPreview] = useState(false);
  const [experiment, setExperiment] = useState<'A' | 'B' | 'C'>('C');
  const fixture = template?.fixture ?? mockMode;
  const submit = useProgramCommand();
  const start = localSchedule(opens);
  const end = localSchedule(closes);
  const ready = (Boolean(initial) || admissionValid) && activity && start && end && start < end && /^\d+$/.test(price) && Number(price) <= 2_000_000
    && /^\d+$/.test(capacity) && /^\d+$/.test(minimum) && Number(minimum) >= 1 && Number(capacity) >= Number(minimum)
    && Number(capacity) <= 30 && (Number(price) === 0 || paymentNotice.trim().length >= 2)
    && additionalCosts.trim().length !== 1
    && contentFields.every(([key]) => copy[key]?.trim().length >= (key === 'description' ? 5 : 2));
  return <Card>
    <Heading title={initial ? '참가 조건 수정' : template ? '기존 운영 정보로 초안 만들기' : '새 프로그램'} />
    {template && <T>소개와 참여 안내를 가져왔어요. 새 모집 기간과 회차를 정한 뒤 공개할 수 있어요.</T>}
    {initial ? <T>공개한 조건을 바꾸면 참가자가 다시 동의해야 합니다. 결제 확인 금액은 환불 확인 대기로 전환됩니다.</T> : <>
      {template ? <T>{template.title}</T> : <ActivityField label="프로그램 활동" value={activity} onChange={setActivity} />}
        <T type="h3">공급자와 프로그램 유형</T>
        {template ? <T>{template.partnerName ?? '플랫폼 운영'}</T> : <Row style={{ flexWrap: 'wrap' }}>
          {platform && <Choice label="플랫폼 운영" active={!partner} onPress={() => { setPartner(undefined); setSource(undefined); }} />}
          {partners.map((item) => <Choice key={item.id} label={item.name} active={partner === item.id}
            onPress={() => { setPartner(item.id); setSource(undefined); }} />)}
        </Row>}
        <Row style={{ flexWrap: 'wrap' }}>{formats.filter((entry) => !template || entry !== 'FOLLOWUP').map((entry) =>
          <Choice key={entry} label={formatLabel[entry]} active={format === entry} onPress={() => {
            setFormat(entry);
            if (entry !== 'FOLLOWUP') setSource(undefined);
          }} />)}</Row>
      {format === 'FOLLOWUP' && <>
      <T type="h3">후속 반의 출발 체험</T>
      <Row style={{ flexWrap: 'wrap' }}>
        {existing.filter((p) => p.kind === 'TRIAL' && ['CLOSED', 'COMPLETED'].includes(p.status) && p.fixture === fixture && p.partnerId === (partner ?? null)).map((p) =>
          <Choice key={p.id} label={p.title + ' 후속 반'} active={source === p.id} onPress={() => setSource(p.id)} />)}
      </Row>
      </>}
      {format !== 'FOLLOWUP' && <>
        <T type="h3">가입 정책</T>
        <Row style={{ flexWrap: 'wrap' }}>{admissions.filter((entry) => entry !== 'AFTER_TRIAL').map((entry) =>
          <Choice key={entry} label={admissionLabel[entry]} active={effectiveAdmission === entry} onPress={() => setAdmission(entry)} />)}</Row>
      </>}
      {platform && !partner && !source && <Row style={{ flexWrap: 'wrap' }}>
        {(['A', 'B', 'C'] as const).map((arm) => <Choice key={arm} label={'운영 실험 ' + arm}
          active={experiment === arm} onPress={() => setExperiment(arm)} />)}
      </Row>}
      {fixture && <Badge tone="warning">개발용 예시</Badge>}
    </>}
    <ProgramCopyDraft onUse={({ description, requirements }) => setCopy((previous) => ({
      ...previous, description: description || previous.description, requirements: requirements || previous.requirements,
    }))} />
    {contentFields.map(([key, label, max]) => <Field key={key} label={label} value={copy[key]} maxLength={max} placeholder={contentExamples[key]}
      multiline={max > 80} onChangeText={(text) => setCopy((previous) => ({ ...previous, [key]: text }))} />)}
    <ScheduleField label="모집 시작" value={opens} onChange={setOpens} />
    <ScheduleField label="모집 마감" value={closes} onChange={setCloses} />
    <Field label="참가비 (원)" keyboardType="number-pad" value={price} onChangeText={setPrice} maxLength={7} />
    <Field label="별도 비용 안내 (선택)" value={additionalCosts} onChangeText={setAdditionalCosts}
      placeholder="예: 음료 약 5천 원 별도, 또는 별도 비용 없음" maxLength={180} multiline />
    <Field label="최소 인원" keyboardType="number-pad" value={minimum} onChangeText={setMinimum} maxLength={2} />
    <Field label="정원" keyboardType="number-pad" value={capacity} onChangeText={setCapacity} maxLength={2} />
    {Number(price) > 0 && <Field label="승인된 외부 결제 안내" multiline value={paymentNotice} onChangeText={setPayment} maxLength={500} />}
    {!initial && <>
      <Button label={preview ? '미리보기 닫기' : '참가자 화면 미리보기'} variant="secondary" disabled={!copy.title?.trim()} onPress={() => setPreview(!preview)} />
      {preview && <Card>
        <Heading title={copy.title} subtitle={copy.venue ? copy.region + ' · ' + copy.venue : undefined} />
        <T>{copy.description}</T><T>{copy.requirements}</T><T>{money(Number(price) || 0)} · 정원 {capacity}명</T>
        <T>별도 비용 · {additionalCosts.trim() || '운영자에게 확인'}</T>
      </Card>}
    </>}
    <Button label={initial ? '변경된 운영 조건 저장' : '프로그램 초안 저장'} busy={submit.isPending} disabled={!ready} onPress={() =>
      submit.mutate({ action: initial ? 'ops_update' : template ? 'ops_repeat' : 'ops_create', body: { ...copy, activity, price: Number(price), minimum: Number(minimum),
        capacity: Number(capacity), opensAt: start, closesAt: end, paymentNotice, additionalCosts,
        ...(initial ? { id: initial.id, version: initial.version } : { id: template?.id, source, experiment, fixture, partner, format,
          admission: effectiveAdmission }) } }, {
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
  const [duplicate, setDuplicate] = useState(false);
  const [rosterFilter, setRosterFilter] = useState<'all' | 'todo' | 'confirmed'>('all');
  const [actionToConfirm, setConfirm] = useState<ProgramCommand>();
  const [selected, setSelected] = useState<string[]>([]);
  const [announcement, setAnnouncement] = useState(program.announcement);
  const [cost, setCost] = useState(String(program.cost ?? 0));
  const [invitee, setInvitee] = useState('');
  const instructor = program.operatorRole === 'INSTRUCTOR';
  const groupCounts = useProgramGroupCounts(program.id, !instructor);
  const command = useProgramCommand();
  const apply = (action: ProgramCommand, fields: RpcBody = {}) => command.mutate({
    action, body: { id: program.id, version: program.version, ...fields },
  }, { onSuccess: () => { setConfirm(undefined); if (action === 'ops_offer') setSelected([]); } });
  const editable = !instructor && (program.status === 'DRAFT' || program.status === 'RECRUITING');
  const metrics = program.metrics;
  const scope = program.status === 'CLOSED' || program.status === 'COMPLETED';
  const next = program.sessions.find((item) => !item.ended);
  const workNeeded = (member: Dashboard['roster'][number]) => !instructor && (
    member.state === 'APPROVAL_PENDING' || member.state === 'PAYMENT_PENDING' && member.payment !== 'COLLECTED'
    || member.payment === 'REFUND_PENDING') || scope && member.state === 'CONFIRMED'
    && program.sessions.some((slot) => (slot.started || slot.ended) && member.attendance[slot.id] !== 'HOST');
  const work = program.roster.filter(workNeeded);
  const roster = rosterFilter === 'todo' ? work : rosterFilter === 'confirmed'
    ? program.roster.filter((member) => member.state === 'CONFIRMED') : program.roster;
  return <>
    {groupCounts.data && groupCounts.data.groups > 0 && <Card>
      <Heading title="친구 그룹별 프로그램 참여" subtitle={groupCounts.data.groups + '개 그룹 · 개별 참가 확정 ' + groupCounts.data.confirmed + '명'} />
    </Card>}
    <Heading title={program.title} subtitle={statusLabel[program.status] + (program.experiment && !program.partnerName ? ' · 운영 실험 ' + program.experiment : '')} />
    <Row style={{ flexWrap: 'wrap' }}>
      {program.fixture && <Badge tone="warning">개발용 예시</Badge>}
      {!instructor && <Button label={duplicate ? '초안 닫기' : '운영 정보 복사해 새 초안'} variant="secondary"
        onPress={() => { setDuplicate(!duplicate); setEditor(false); }} />}
      {editable && <Button label={editor ? '조건 수정 닫기' : '참가 조건 수정'} variant="secondary" onPress={() => { setEditor(!editor); setDuplicate(false); }} />}
      {!program.source && program.admission !== 'INVITE' && program.status !== 'DRAFT' && <NavRow href={experienceHref(program.id)} title="공개 페이지" icon="arrow-right" />}
    </Row>
    <Card>
      <Heading title="지금 처리할 업무" />
      {next && <T>다음 회차 {sessionTime(next.startsAt)} · {next.agenda}</T>}
      <T>{work.length ? '확인이 필요한 신청자 ' + work.length + '명' : '지금 확인할 신청 업무가 없어요.'}</T>
      {Boolean(work.length) && <Button label="확인 필요한 신청자만 표시" compact variant="secondary" onPress={() => setRosterFilter('todo')} />}
    </Card>
    <OperatorQuality cohort={program.id} />
    {!instructor && ['DRAFT', 'RECRUITING', 'CLOSED'].includes(program.status) && <ProgramExchangeEditor id={program.id} />}
    {duplicate && <ProgramEditor template={program} platform={program.operatorRole === 'PLATFORM'} />}
    {editor && editable && <ProgramEditor key={program.version} initial={program} />}
    <Card>
      <Heading title="회차와 모집 상태" />
      {program.sessions.map((session) => <SessionEditor key={session.id + ':' + program.version} program={program} session={session} editable={editable} />)}
      {editable && (program.kind === 'SEASON' || program.sessions.length === 0) && <SessionEditor program={program} editable />}
      {!instructor && <Row style={{ flexWrap: 'wrap' }}>
        {program.status === 'DRAFT' && <Button label="모집 시작" busy={command.isPending} onPress={() => apply('ops_publish')} />}
        {program.status === 'RECRUITING' && <Button label="모집 마감" busy={command.isPending} onPress={() => setConfirm('ops_close')} />}
        {program.status === 'CLOSED' && <Button label="운영 완료" busy={command.isPending} onPress={() => apply('ops_complete')} />}
        {['DRAFT', 'RECRUITING', 'CLOSED'].includes(program.status) && <Button label="프로그램 취소" variant="danger" onPress={() => setConfirm('ops_cancel_cohort')} />}
      </Row>}
      {actionToConfirm && <Card><T>{actionToConfirm === 'ops_close' ? '미확정 신청을 종료하고 확정 참가자와 진행합니다.'
        : '신청을 취소하고 결제 확인된 금액을 환불 확인 대기로 전환합니다.'}</T>
        <Button label="운영 변경 확정" busy={command.isPending} onPress={() => apply(actionToConfirm)} />
        <Button label="돌아가기" variant="ghost" onPress={() => setConfirm(undefined)} />
      </Card>}
    </Card>
    {!instructor && program.source && <Card>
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
      {!instructor && program.admission === 'INVITE' && program.status === 'RECRUITING' && <>
        <Field label="초대할 계정 ID" value={invitee} onChangeText={setInvitee} maxLength={36} autoCapitalize="none" />
        <Button label="참가 초대 보내기" busy={command.isPending}
          disabled={!programId.safeParse(invitee.trim()).success} onPress={() => apply('ops_invite', { user: invitee.trim() })} />
      </>}
      {!instructor && program.roster.some((member) => member.state === 'EXPIRED') && <Button label="만료된 결제 자리 정리"
        variant="secondary" busy={command.isPending} onPress={() => apply('ops_expire')} />}
      <Row style={{ flexWrap: 'wrap' }}>
        <Choice label="전체 신청자" active={rosterFilter === 'all'} onPress={() => setRosterFilter('all')} />
        <Choice label="확인 필요" active={rosterFilter === 'todo'} onPress={() => setRosterFilter('todo')} />
        <Choice label="확정 참가자" active={rosterFilter === 'confirmed'} onPress={() => setRosterFilter('confirmed')} />
      </Row>
      {roster.length === 0 && <T>이 조건에 해당하는 신청자가 없어요.</T>}
      {roster.map((member) => <ManageMember key={member.id} member={member} program={program}
        busy={command.isPending} apply={apply} />)}
      {program.operatorRole === 'PLATFORM' && <NavRow href="/moderation" title="신고와 이의제기 검토" icon="shield" />}
    </Card>
    {!instructor && <Card>
      <Heading title="공지와 운영 비용" />
      <Field label="프로그램 공지" multiline value={announcement} onChangeText={setAnnouncement} maxLength={500} />
      <Field label="직접 운영비 합계 (원)" keyboardType="number-pad" value={cost} onChangeText={setCost} maxLength={9} />
      <Button label="공지와 비용 저장" busy={command.isPending} disabled={!/^\d+$/.test(cost) || Number(cost) > 100_000_000}
        onPress={() => apply('ops_announce', { announcement, cost: Number(cost) })} />
    </Card>}
    {metrics && <Card>
      <Heading title="프로그램 결과와 운영 기록" />
      <T>신청 기록 {metrics.members}명 · 결제 확인 {metrics.paid}명 · 진행자 참석 확인 {metrics.attended}명</T>
      <T>결제 확인 후 참석 {metrics.paidAndAttended}명 · 후속 반 결제 확인 {metrics.paidFollowup}명</T>
      <T>만족도 응답 {metrics.feedback}건 · 활동 {metrics.activityScore ?? '미집계'} · 집단 {metrics.groupScore ?? '미집계'}</T>
      <T>혼자여도 참여 응답 {metrics.wouldReturnAlone}건 · 독립 참여 재신청 {metrics.independentRetries}명</T>
      <T>수납 {metrics.collectedAmount.toLocaleString('ko-KR')}원 · 환불 {metrics.refundedAmount.toLocaleString('ko-KR')}원</T>
      <T>{program.fixture ? '모의' : '운영'} 직접 공헌이익 {metrics.net.toLocaleString('ko-KR')}원</T>
      {program.audit.slice(0, 8).map((entry, index) => <T key={entry.at + ':' + index} type="small">{sessionTime(entry.at)} · {entry.event}</T>)}
    </Card>}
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
