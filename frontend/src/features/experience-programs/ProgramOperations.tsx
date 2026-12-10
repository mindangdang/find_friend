import { useProgramGroupCounts } from '@/features/friend-groups/api';
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Badge, Button, Card, Choice, Empty, ErrorText, Field, Heading, NavRow, Row, Screen, Skeleton, T } from '@/components/ui';
import type { RpcBody } from '@/infrastructure/supabase/contracts';
import { useData } from '@/lib/api';
import { useOperationDetail, useProgramCommand, useProgramOperations, type ProgramCommand } from './api';
import { usePartners } from './partner-api';
import { OperatorQuality } from './ExperienceConnections';
import { ProgramExchangeEditor } from './ProgramExchange';
import { ProgramEditor } from './ProgramEditor';
import { ProgramRoster, pendingRoster, type RosterFilter, type OperationAction } from './ProgramRoster';
import { SessionEditor } from './ProgramScheduleEditor';
import { experienceHref, money, operationsHref, programId, sessionTime, type Dashboard, type Program } from './contract';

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
    {list.data?.map((item) => <NavRow key={item.id} href={operationsHref(item.id)} title={item.title} icon="calendar"
      subtitle={(item.fixture ? '개발용 예시 · ' : '') + statusLabel[item.status]} />)}
  </Screen>;
}

const statusLabel: Record<Program['status'], string> = {
  DRAFT: '작성 중', RECRUITING: '모집 중', CLOSED: '모집 마감', COMPLETED: '체험 완료', CANCELLED: '운영 취소',
};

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
  const [rosterFilter, setRosterFilter] = useState<RosterFilter>('all');
  const [actionToConfirm, setConfirm] = useState<ProgramCommand>();
  const [selected, setSelected] = useState<string[]>([]);
  const instructor = program.operatorRole === 'INSTRUCTOR';
  const groupCounts = useProgramGroupCounts(program.id, !instructor);
  const command = useProgramCommand();
  const apply = (action: ProgramCommand, fields: RpcBody = {}) => command.mutate({
    action, body: { id: program.id, version: program.version, ...fields },
  }, { onSuccess: () => { setConfirm(undefined); if (action === 'ops_offer') setSelected([]); } });
  const editable = !instructor && (program.status === 'DRAFT' || program.status === 'RECRUITING');
  const metrics = program.metrics;
  const next = program.sessions.find((item) => !item.ended);
  const work = pendingRoster(program);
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
    <ProgramRoster program={program} work={work} rosterFilter={rosterFilter} setRosterFilter={setRosterFilter} apply={apply} busy={command.isPending} />
    {!instructor && <OperationAnnouncement program={program} apply={apply} busy={command.isPending} />}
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

function OperationAnnouncement({ program, busy, apply }: { program: Dashboard; busy: boolean; apply: OperationAction }) {
  const [announcement, setAnnouncement] = useState(program.announcement);
  const [cost, setCost] = useState(String(program.cost ?? 0));
  return <Card>
    <Heading title="공지와 운영 비용" />
    <Field label="프로그램 공지" multiline value={announcement} onChangeText={setAnnouncement} maxLength={500} />
    <Field label="직접 운영비 합계 (원)" keyboardType="number-pad" value={cost} onChangeText={setCost} maxLength={9} />
    <Button label="공지와 비용 저장" busy={busy} disabled={!/^\d+$/.test(cost) || Number(cost) > 100_000_000}
      onPress={() => apply('ops_announce', { announcement, cost: Number(cost) })} />
  </Card>;
}
