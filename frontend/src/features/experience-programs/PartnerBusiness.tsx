import { useState } from 'react';
import { Badge, Button, Card, Choice, ErrorText, Field, Heading, Row, Skeleton, T } from '@/components/ui';
import { money, sessionTime } from './contract';
import { businessEvents, useBusinessReport, useBusinessWrite, type BusinessRecord } from './business-api';

type Event = typeof businessEvents[number];
const labels = {
  REPORTED: '유입 신고', NEW: '신규 고객 확인', EXISTING: '기존 고객 확인', REGISTERED: '유료 등록 확인',
  REFUNDED: '등록액 환불', RENEWED: '재등록 확인', FEE_CONFIRMED: '수수료 확정', FEE_RECEIVED: '수수료 수납',
  FEE_RETURNED: '수수료 반환', VOID: '기록 무효',
};
const sources = { PROGRAM: '프로그램', REFERRAL: '소개', OTHER: '기타' };
const monetaryEvents: Event[] = ['REGISTERED', 'REFUNDED', 'RENEWED', 'FEE_RECEIVED', 'FEE_RETURNED'];

export function PartnerBusiness({ partner, platform }: { partner: string; platform: boolean }) {
  const report = useBusinessReport(partner);
  const data = report.data;
  if (!data) return report.error ? <ErrorText error={report.error} retry={() => void report.refetch()} /> : <Skeleton />;
  const totals = data.summary;
  return <Card>
    <Heading title="고객 유입과 수수료" />
    <T>유입 신고 {totals.reported}명 · 신규 확인 {totals.acquired}명 · 체험 참석 {totals.attended}명 · 신규 유료 등록 {totals.registered}명 · 재등록 {totals.renewals}건</T>
    <T>신규 등록 거래액 {money(totals.gross)} · 환불 {money(totals.refunded)} · 환불 반영 {money(totals.gross - totals.refunded)}</T>
    <T>확정 수수료 {money(totals.confirmedFee)} · 순수납 {money(totals.receivedFee)}</T>
    <T>계약 수수료율 {data.basisPoints === null ? '계약 기록 없음' : data.basisPoints / 100 + '%'}</T>
    {platform && <TermsForm partner={partner} />}
    {data.records.length === 0 && <T>프로그램 운영 화면에서 첫 참가 신청의 유입을 기록할 수 있어요.</T>}
    {data.records.map((entry) => <RecordCard key={entry.id} entry={entry} partner={partner} platform={platform} />)}
  </Card>;
}

function TermsForm({ partner }: { partner: string }) {
  const write = useBusinessWrite(partner);
  const [editing, setEditing] = useState(false);
  const [rate, setRate] = useState('');
  const [evidence, setEvidence] = useState('');
  const valid = rate === '' || (/^\d{1,3}(\.\d{1,2})?$/.test(rate) && Number(rate) <= 100);
  return <>
    <Button label={editing ? '계약 편집 닫기' : '계약 수수료율 기록'} variant="secondary" onPress={() => setEditing(!editing)} />
    {editing && <>
      <Field label="수수료율 (%)" placeholder="공란은 계약 종료"
        value={rate} onChangeText={setRate} keyboardType="decimal-pad" maxLength={6} />
      <Field label="계약 확인 근거" value={evidence} onChangeText={setEvidence} maxLength={240} />
      <Button label="계약 기록 저장" disabled={!valid || evidence.trim().length < 2} busy={write.isPending}
        onPress={() => write.mutate({ action: 'terms', body: { evidence, basisPoints: rate === '' ? null : Math.round(Number(rate) * 100) } },
          { onSuccess: () => { setEditing(false); setEvidence(''); setRate(''); } })} />
      <ErrorText error={write.error} />
    </>}
  </>;
}

function RecordCard({ entry, partner, platform }: { entry: BusinessRecord; partner: string; platform: boolean }) {
  const [event, setEvent] = useState<Event>();
  const [evidence, setEvidence] = useState('');
  const [amount, setAmount] = useState('');
  const [audit, setAudit] = useState(false);
  const write = useBusinessWrite(partner);
  const events = businessEvents.filter((item) => {
    if (item === 'NEW' || item === 'EXISTING') return !entry.customer;
    if (item === 'REGISTERED') return entry.customer === 'NEW' && entry.gross === 0;
    if (item === 'REFUNDED' || item === 'RENEWED') return entry.gross > entry.refunds;
    if (item === 'FEE_CONFIRMED') return !entry.confirmed && entry.due !== null;
    if (item === 'FEE_RECEIVED') return entry.confirmed && (entry.due ?? 0) > entry.receipts;
    if (item === 'FEE_RETURNED') return entry.confirmed && entry.receipts > (entry.due ?? 0);
    return entry.gross === entry.refunds && entry.receipts === 0;
  });
  const monetary = event && monetaryEvents.includes(event);
  return <Card>
    <Heading title={entry.nickname} subtitle={entry.title} />
    <T>첫 신청 {sessionTime(entry.firstApplication)} · {sources[entry.source as keyof typeof sources]} 유입</T>
    <Row style={{ flexWrap: 'wrap' }}>
      <Badge>{entry.customer ? labels[entry.customer] : '공급자 신고 접수'}</Badge>
      {entry.attended && <Badge>진행자 참석 확인</Badge>}
      {entry.fixture && <Badge tone="warning">모의 기록</Badge>}
      {entry.void && <Badge tone="warning">무효</Badge>}
    </Row>
    <T>등록 {money(entry.gross)} · 환불 {money(entry.refunds)} · 재등록 {entry.renewals}건</T>
    <T>{entry.confirmed ? '환불 반영 확정 수수료' : '산정 수수료'} {entry.due === null ? '미산정' : money(entry.due)} · 순수납 {money(entry.receipts)}</T>
    <Button label={audit ? '변경 기록 접기' : '변경 기록 보기'} variant="secondary" onPress={() => setAudit(!audit)} />
    {audit && entry.history.map((item, index) => <T key={item.at + ':' + index} type="small">
      {sessionTime(item.at)} · {labels[item.event]}{item.amount !== null ? ' · ' + money(item.amount) : ''} · {item.evidence}
    </T>)}
    {platform && !entry.void && <Row style={{ flexWrap: 'wrap' }}>
      {events.map((item) => <Choice key={item} label={labels[item]} active={item === event} onPress={() => setEvent(item === event ? undefined : item)} />)}
    </Row>}
    {event && <>
      {monetary && <Field label="확인 금액 (원)" value={amount} onChangeText={setAmount} maxLength={9} keyboardType="number-pad" />}
      <Field label="확인 근거" placeholder="영수증 또는 운영 확인 번호" value={evidence} onChangeText={setEvidence} maxLength={240} />
      <Button label={labels[event] + ' 저장'} busy={write.isPending}
        disabled={evidence.trim().length < 2 || Boolean(monetary && (!/^\d+$/.test(amount) || Number(amount) <= 0 || Number(amount) > 100_000_000))}
        onPress={() => write.mutate({ action: 'record', body: { id: entry.id, event, evidence, amount: monetary ? Number(amount) : undefined } },
          { onSuccess: () => { setEvent(undefined); setEvidence(''); setAmount(''); } })} />
      <ErrorText error={write.error} />
    </>}
  </Card>;
}

export function AcquisitionForm({ partner, cohort, user }: { partner: string; cohort: string; user: string }) {
  const write = useBusinessWrite(partner);
  const [opened, setOpened] = useState(false);
  const [evidence, setEvidence] = useState('');
  const [source, setSource] = useState<keyof typeof sources>('PROGRAM');
  return <>
    <Button label={opened ? '유입 신고 닫기' : '첫 참가 유입 신고'} variant="secondary" onPress={() => setOpened(!opened)} />
    {opened && <>
      <Row style={{ flexWrap: 'wrap' }}>{(Object.keys(sources) as (keyof typeof sources)[]).map((item) =>
        <Choice key={item} label={sources[item]} active={source === item} onPress={() => setSource(item)} />)}</Row>
      <Field label="신고 확인 근거" value={evidence} onChangeText={setEvidence} maxLength={240} />
      <Button label="유입 신고 저장" busy={write.isPending} disabled={evidence.trim().length < 2}
        onPress={() => write.mutate({ action: 'report', body: { cohort, user, source, evidence } },
          { onSuccess: () => { setOpened(false); setEvidence(''); } })} />
      <ErrorText error={write.error} />
    </>}
    {write.isSuccess && <T accessibilityLiveRegion="polite">유입 신고를 저장했어요.</T>}
  </>;
}
