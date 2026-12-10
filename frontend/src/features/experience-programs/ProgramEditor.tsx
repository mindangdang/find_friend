import { router } from 'expo-router';
import { useState } from 'react';
import { Badge, Button, Card, Choice, ErrorText, Field, Heading, Row, T } from '@/components/ui';
import { mockMode } from '@/lib/config';
import { useProgramCommand } from './api';
import { ActivityField, localSchedule, ScheduleField, scheduleInput } from './ProgramFields';
import type { Partner } from './partner-api';
import { ProgramCopyDraft } from './ProgramCopyDraft';
import { admissionLabel, admissions, formatLabel, formats, money, operationsHref, type Dashboard, type Program } from './contract';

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

export function ProgramEditor({ initial, template, existing = [], partners = [], platform = false, suggestedActivity, suggestedPartner }: {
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
        onSuccess: (data) => { if (!initial && typeof data === 'object' && 'title' in data) router.replace(operationsHref(data.id)); },
      })} />
    {submit.isSuccess && initial && <T accessibilityLiveRegion="polite">운영 조건을 저장했어요.</T>}
    <ErrorText error={submit.error} />
  </Card>;
}
