import { useMutation, useQuery } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { useState } from 'react';
import { z } from 'zod';
import { Busy, Button, Card, ErrorText, Field, Heading, NavRow, Row, Screen, T } from '@/components/ui';
import { rpcOutput } from '@/infrastructure/supabase/rpc';
import { supabase, useApp, useData } from '@/lib/api';
import { confirmed, verification } from './pilot-api';

const switches = { matching: '신규 자동 매칭', payment: '신규 보증금', recruitment: '신규 공개 모집' } as const;
const capabilities = ['matching', 'payment', 'recruitment'] as const;
const overview = z.object({ matching: z.boolean(), payment: z.boolean(), recruitment: z.boolean(),
  waiting: z.number(), offers: z.number(), groups: z.number(), scheduled: z.number(),
  paid: z.number(), returned: z.number(), review: z.number() });
const jobHealth = z.object({ healthy: z.boolean(), succeededAt: z.string().nullable() });
const healthResult = z.object({
  database: z.literal(true), policyConfigured: z.boolean(), photoCleanupPending: z.number(),
  cron: z.record(z.string(), jobHealth), workers: z.record(z.string(), jobHealth),
  finance: z.object({ paymentReview: z.number(), refundFailed: z.number(), refundDelayed: z.number(), paymentRecheckDue: z.number() }),
});
const maintenanceNames: Record<string, string> = {
  'dongne-friend-group-match': '자동 매칭', 'dongne-friend-group-commitments': '그룹 약속 만료',
  'dongne-pilot-reminders': '파일럿 알림', 'dongne-pilot-payments': '결제 예약 작업',
  'dongne-pilot-photo-cleanup': '사진 정리 예약 작업', 'dongne-maintenance': '약속 만료',
  payments: '결제 처리', photos: '사진 정리',
};
const pendingPhotos = z.array(z.object({ uid: z.uuid(), consented_at: z.string() }));
const pendingEmails = z.array(z.object({ id: z.uuid(), title: z.string(), created_at: z.string() }));
const individual = z.object({ status: z.string(), identity: z.boolean(), face: z.string().nullable(), approved: z.boolean(),
  phoneChange: z.boolean(), matchState: z.enum(['WAITING', 'PROPOSED', 'ACCEPTED', 'ACTIVE', 'IDLE']).nullable(),
  lastMatchFailure: z.string().nullable() });
const matchStates = { WAITING: '대기 중', PROPOSED: '응답 대기', ACCEPTED: '수락', ACTIVE: '그룹 활성', IDLE: '대기 종료' };

export function PilotOperations() {
  const uid = useApp((state) => state.uid);
  const self = useData('self');
  const level = useQuery({
    queryKey: [uid, 'pilot_mfa'], gcTime: 0,
    queryFn: async () => {
      const { data, error } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
      if (error) throw new Error('현재 인증 상태를 확인할 수 없어요.');
      return data.currentLevel === 'aal2';
    },
  });
  return <Screen back>
    <Heading title="운영자 인증 및 도구" />
    {self.isPending || level.isPending ? <Busy /> :
      self.error || level.error ? <ErrorText error={self.error ?? level.error}
        retry={() => void Promise.all([self.refetch(), level.refetch()])} /> :
        !level.data ? <OperatorMfa authenticated={level.refetch} /> : <>
          {(self.data?.admin || self.data?.contentOperator) && <>
            <NavRow href="/content-admin" title="콘텐츠 운영" icon="settings" />
            <NavRow href="/market-admin" title="동네 수요와 운영 대기열" icon="settings" />
          </>}
          {self.data?.supplierOperator && !self.data.admin &&
            <NavRow href="/experience-operations" title="프로그램 운영" icon="settings" />}
          {(self.data?.admin || self.data?.supplierOperator) &&
            <NavRow href="/benefit-redemption" title="제휴 혜택 사용 확인" icon="check-circle" push />}
          {self.data?.admin && <OperatorTools uid={uid} />}
        </>}
  </Screen>;
}

function OperatorMfa({ authenticated }: { authenticated: () => unknown }) {
  const [factor, setFactor] = useState<{ id: string; secret?: string }>();
  const [code, setCode] = useState('');
  const prepare = useMutation({
    mutationFn: async () => {
      const { data, error } = await supabase.auth.mfa.listFactors();
      if (error) throw new Error('2단계 인증 설정을 확인해 주세요.');
      if (data.totp[0]) return { id: data.totp[0].id };
      if (data.all.some((item) => item.status === 'unverified')) {
        throw new Error('확인되지 않은 인증 앱 등록이 있어요. 운영 관리자에게 초기화를 요청해 주세요.');
      }
      const enrolled = await supabase.auth.mfa.enroll({ factorType: 'totp' });
      if (enrolled.error) throw new Error('인증 앱을 등록할 수 없어요.');
      return { id: enrolled.data.id, secret: enrolled.data.totp.secret };
    },
    onSuccess: setFactor,
  });
  const verify = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: id, code });
      if (error) throw new Error('인증 앱의 최신 코드를 확인해 주세요.');
    },
    onSuccess: () => { setFactor(undefined); setCode(''); authenticated(); },
  });
  return <Card>
    <T type="h3">운영자 2단계 인증</T>
    {!factor ? <Button label="인증 앱으로 확인" busy={prepare.isPending} onPress={() => prepare.mutate()} /> : <>
      {factor.secret ? <><T>인증 앱에 아래 설정 키를 직접 추가해 주세요.</T><T selectable>{factor.secret}</T></> : null}
      <Field label="인증 앱 코드" value={code} onChangeText={setCode} keyboardType="number-pad" autoComplete="off" maxLength={6} />
      <Button label="인증 확인" disabled={!/^\d{6}$/.test(code)} busy={verify.isPending} onPress={() => verify.mutate(factor.id)} />
    </>}
    <ErrorText error={prepare.error ?? verify.error} />
  </Card>;
}

function OperatorTools({ uid }: { uid: string | null }) {
  const [target, setTarget] = useState('');
  const [searched, setSearched] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const base = [uid, 'pilot_operations'];
  const status = useQuery({ queryKey: [...base, 'status'], gcTime: 0,
    queryFn: () => rpcOutput('pilot_operations', 'status', {}, overview) });
  const health = useQuery({
    queryKey: [...base, 'health'], gcTime: 0,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('pilot_health', { action: 'status' });
      if (error) throw new Error('운영 상태를 확인할 수 없어요.');
      return healthResult.parse(data);
    },
  });
  const participant = useQuery({ queryKey: [...base, 'participant', searched], enabled: Boolean(searched), gcTime: 0,
    queryFn: () => rpcOutput('pilot_operations', 'participant', { uid: searched }, individual) });
  const change = useMutation({
    mutationFn: (input: { action: 'switch'; capability: keyof typeof switches; enabled: boolean } |
      { action: 'approve' | 'phone_change'; uid: string; enabled: boolean }) => {
      const { action, ...body } = input;
      return action === 'phone_change'
        ? rpcOutput('pilot_operations', action, body, confirmed) : rpcOutput('pilot_access', action, body, confirmed);
    },
    onSuccess: async () => { setConfirmation(''); await Promise.all([status.refetch(), searched ? participant.refetch() : undefined]); },
  });
  const confirm = (label: string, operation: () => void) => confirmation === label ? operation() : setConfirmation(label);
  return <>
    <Card>
      <T type="h3">신규 참여 제어</T>
      {status.data && capabilities.map((capability) => {
        const enabled = status.data[capability];
        const label = switches[capability] + (enabled ? ' 중지' : ' 시작');
        return <Button key={capability} label={label + (confirmation === label ? ' 확인' : '')} variant={enabled ? 'danger' : 'secondary'}
          busy={change.isPending} onPress={() => confirm(label, () => change.mutate({ action: 'switch', capability, enabled: !enabled }))} />;
      })}
      {status.data && <>
        <T type="small">매칭 대기 {status.data.waiting}명 · 제안 {status.data.offers}건 · 활성 그룹 {status.data.groups}개 · 예정 약속 {status.data.scheduled}건</T>
        <T type="small">실결제 {status.data.paid}건 · 실제 반환 {status.data.returned}건 · 확인 필요 {status.data.review}건</T>
      </>}
      <ErrorText error={status.error ?? change.error} />
    </Card>
    <Card>
      <T type="h3">파일럿 참가자 승인</T>
      <Field label="참가자 계정 ID" value={target} onChangeText={(value) => { setTarget(value); setSearched(''); setConfirmation(''); }} autoCapitalize="none" />
      <Button label="가입 상태 확인" variant="secondary" disabled={!z.uuid().safeParse(target.trim()).success}
        onPress={() => setSearched(target.trim())} />
      {participant.data && <>
        <T>계정 {participant.data.status} · PASS {participant.data.identity ? '확인 완료' : '대기'} · 사진 {participant.data.face ?? '대기'}</T>
        <T type="small">매칭 {participant.data.matchState ? matchStates[participant.data.matchState] : '신청 기록 없음'}
          {participant.data.lastMatchFailure ? ` · 최근 ${participant.data.lastMatchFailure}` : ''}</T>
        <Button label={(participant.data.approved ? '승인 철회' : '파일럿 승인') + (confirmation === searched ? ' 확인' : '')}
          variant={participant.data.approved ? 'danger' : 'secondary'} busy={change.isPending}
          onPress={() => confirm(searched, () => change.mutate({ action: 'approve', uid: searched, enabled: !participant.data.approved }))} />
        {participant.data.approved && participant.data.identity ? <Button
          label={(participant.data.phoneChange ? '번호 변경 승인 철회' : '번호 변경 30분 허용') +
            (confirmation === 'phone_change' ? ' 확인' : '')}
          variant="ghost" busy={change.isPending} onPress={() => confirm('phone_change', () =>
            change.mutate({ action: 'phone_change', uid: searched, enabled: !participant.data.phoneChange }))} /> : null}
      </>}
      <ErrorText error={participant.error} />
    </Card>
    <Card>
      <T type="h3">운영 상태</T>
      {health.data && <>
        <T>DB 연결 정상 · 정책 {health.data.policyConfigured ? '설정됨' : '확인 필요'}</T>
        <T>결제 검토 {health.data.finance.paymentReview}건 · 재확인 지연 {health.data.finance.paymentRecheckDue}건</T>
        <T>반환 실패 {health.data.finance.refundFailed}건 · 반환 지연 {health.data.finance.refundDelayed}건</T>
        <T>사진 정리 대기 {health.data.photoCleanupPending}건</T>
        {Object.entries({ ...health.data.cron, ...health.data.workers }).map(([job, entry]) =>
          <T key={job} type="small">{maintenanceNames[job] ?? job} · {entry.healthy ? '정상' : '확인 필요'}
            {entry.succeededAt ? ' · ' + new Date(entry.succeededAt).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' }) : ''}</T>)}
      </>}
      <Button label="운영 상태 새로고침" variant="secondary" busy={health.isFetching} onPress={() => void health.refetch()} />
      <ErrorText error={health.error} />
    </Card>
    <FaceReview uid={uid} />
    <ManualEmail uid={uid} />
    <NavRow href="/moderation" title="결제 대사·환불·신고·참석 이의제기" icon="shield" />
    <NavRow href="/experience-operations" title="프로그램 운영 및 참석" icon="settings" />
  </>;
}

function FaceReview({ uid }: { uid: string | null }) {
  const [preview, setPreview] = useState<{ uid: string; photo: string; url: string }>();
  const [confirmRetake, setConfirmRetake] = useState(false);
  const list = useQuery({ queryKey: [uid, 'pilot_face_review'], enabled: false, gcTime: 0,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('pilot_face_review', { action: 'list' });
      if (error) throw new Error('검토가 필요한 사진 목록을 가져오지 못했어요.');
      return pendingPhotos.parse(data);
    } });
  const view = useMutation({
    mutationFn: async (target: string) => {
      setPreview(undefined);
      const data = await verification('face-preview', z.object({ photo: z.string(), url: z.url() }), { target });
      return { uid: target, ...data };
    },
    onSuccess: (data) => { setPreview(data); setConfirmRetake(false); },
  });
  const review = useMutation({
    mutationFn: async ({ action, target }: { action: string; target: NonNullable<typeof preview> }) => {
      const { error } = await supabase.rpc('pilot_face_review', { action, target: target.uid, photo: target.photo });
      if (error) throw new Error('검토 결과를 저장하지 못했어요. 최신 사진으로 다시 확인해 주세요.');
    },
    onSuccess: async () => { setPreview(undefined); view.reset(); await list.refetch(); },
  });
  return <Card>
    <T type="h3">얼굴 사진 검토</T>
    <Button label="검토 대기 목록 확인" variant="secondary" busy={list.isFetching} onPress={() => void list.refetch()} />
    {list.data?.map((item) => <Button key={item.uid} label={item.uid} variant="ghost" busy={view.isPending}
      onPress={() => view.mutate(item.uid)} />)}
    {list.data?.length === 0 && <T>검토 대기 사진이 없어요.</T>}
    {preview && <>
      <T selectable>{preview.uid}</T>
      <Image source={preview.url} cachePolicy="none" contentFit="contain" alt="운영자가 확인하는 제출 사진" style={{ width: '100%', height: 240 }} />
      <Row style={{ flexWrap: 'wrap' }}>
        <Button label="대면 확인 후 승인" variant="secondary" busy={review.isPending}
          onPress={() => review.mutate({ action: 'approve_in_person', target: preview })} />
        <Button label="영상 확인 후 승인" variant="secondary" busy={review.isPending}
          onPress={() => review.mutate({ action: 'approve_video', target: preview })} />
        <Button label={confirmRetake ? '다시 제출 요청 확인' : '다시 제출 요청'} variant="danger" busy={review.isPending}
          onPress={() => confirmRetake ? review.mutate({ action: 'retake', target: preview }) : setConfirmRetake(true)} />
      </Row>
    </>}
    <ErrorText error={list.error ?? view.error ?? review.error} />
  </Card>;
}

function ManualEmail({ uid }: { uid: string | null }) {
  const [reserved, setReserved] = useState<{ id: string; email: string }>();
  const list = useQuery({ queryKey: [uid, 'pilot_email_queue'], enabled: false, gcTime: 0,
    queryFn: () => rpcOutput('pilot_operations', 'email_queue', {}, pendingEmails) });
  const reserve = useMutation({
    mutationFn: async (id: string) => ({ id, ...await rpcOutput('pilot_operations', 'email_reserve', { id }, z.object({ email: z.email() })) }),
    onSuccess: setReserved,
  });
  const sent = useMutation({
    mutationFn: (id: string) => rpcOutput('pilot_operations', 'email_sent', { id }, confirmed),
    onSuccess: async () => { setReserved(undefined); reserve.reset(); await list.refetch(); },
  });
  return <Card>
    <T type="h3">이메일 안내 기록</T>
    <Button label="안내 대기 목록 확인" variant="secondary" busy={list.isFetching} onPress={() => void list.refetch()} />
    {list.data?.map((item) => <Button key={item.id} label={item.title + ' · 수신 주소 확인'} variant="ghost"
      disabled={Boolean(reserved)} onPress={() => reserve.mutate(item.id)} />)}
    {list.data?.length === 0 && <T>이메일 수신에 동의한 안내 대상이 없어요.</T>}
    {reserved && <>
      <T selectable>{reserved.email}</T>
      <T>승인된 운영 메일에서 앱 접속 안내만 전달하고, 전송한 뒤에 기록해 주세요.</T>
      <Button label="전달 완료 기록" variant="secondary" busy={sent.isPending} onPress={() => sent.mutate(reserved.id)} />
    </>}
    <ErrorText error={list.error ?? reserve.error ?? sent.error} />
  </Card>;
}
