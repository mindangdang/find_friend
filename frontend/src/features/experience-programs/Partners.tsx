import { useState } from 'react';
import { Badge, Button, Card, Choice, Empty, ErrorText, Field, Heading, NavRow, Row, Screen, Skeleton, T } from '@/components/ui';
import { useData } from '@/lib/api';
import { ProviderDemand } from './ActivityDemand';
import { PartnerBusiness } from './PartnerBusiness';
import { programId } from './contract';
import { partnerRoles, usePartners, usePartnerWrite, type Partner } from './partner-api';

const statusLabels: Record<Partner['status'], string> = {
  PENDING: '검토 대기', NEEDS_CHANGES: '수정 요청', APPROVED: '운영 승인', SUSPENDED: '운영 정지',
  REVOKED: '자격 철회', ENDED: '운영 종료',
};
const kindLabels = { FACILITY: '전문 시설', HOST: '모임장' };
const roleLabels = { PLATFORM: '플랫폼 관리자', ADMIN: '공급자 관리자', OPERATOR: '운영자', INSTRUCTOR: '강사' };
const transitions: Partial<Record<Partner['status'], Partner['status'][]>> = {
  PENDING: ['APPROVED', 'NEEDS_CHANGES', 'REVOKED'], NEEDS_CHANGES: ['REVOKED'],
  APPROVED: ['SUSPENDED', 'REVOKED', 'ENDED'], SUSPENDED: ['APPROVED', 'REVOKED', 'ENDED'],
};

export default function Partners() {
  const list = usePartners();
  const self = useData('self');
  const [apply, setApply] = useState(false);
  const canOperate = self.data?.admin || list.data?.some((item) => item.status === 'APPROVED' && item.role);
  return <Screen back pageWidth={760}>
    <Heading title="공급자 신청과 운영" subtitle="전문 시설과 모임장은 검토를 거쳐 프로그램을 열 수 있어요." />
    <Row style={{ flexWrap: 'wrap' }}>
      <Button label={apply ? '신청서 닫기' : '공급자 신청'} icon="plus" onPress={() => setApply(!apply)} />
      {canOperate && <NavRow href="/experience-operations" title="프로그램 운영" icon="calendar" />}
    </Row>
    {apply && <Application done={() => setApply(false)} />}
    {list.isPending && <Skeleton />}
    <ErrorText error={list.error} retry={() => void list.refetch()} />
    {!apply && list.data?.length === 0 && <Empty title="등록된 공급자가 없어요" icon="users" />}
    {list.data?.map((partner) => <PartnerCard key={partner.id + ':' + partner.status} partner={partner} />)}
  </Screen>;
}

function Application({ partner, done }: { partner?: Partner; done: () => void }) {
  const write = usePartnerWrite();
  const [kind, setKind] = useState<Partner['kind']>(partner?.kind ?? 'FACILITY');
  const [name, setName] = useState(partner?.name ?? '');
  const [region, setRegion] = useState(partner?.region ?? '');
  const [introduction, setIntroduction] = useState(partner?.introduction ?? '');
  const [contact, setContact] = useState(partner?.contact ?? '');
  const ready = name.trim().length >= 2 && region.trim().length >= 2
    && introduction.trim().length >= 5 && contact.trim().length >= 5;
  return <Card>
    <Heading title={partner ? '공급자 신청 수정' : '공급자 신청서'} />
    {!partner && <Row style={{ flexWrap: 'wrap' }}>{(['FACILITY', 'HOST'] as const).map((entry) =>
      <Choice key={entry} label={kindLabels[entry]} active={kind === entry} onPress={() => setKind(entry)} />)}</Row>}
    <Field label="운영 이름" value={name} onChangeText={setName} maxLength={80} />
    <Field label="활동 지역" value={region} onChangeText={setRegion} maxLength={80} />
    <Field label="시설 또는 모임 소개" value={introduction} onChangeText={setIntroduction} maxLength={1000} multiline />
    <Field label="운영 검토용 연락처" value={contact} onChangeText={setContact} maxLength={200} />
    <T type="small">연락처는 공급자 신청 검토와 운영에만 사용해요.</T>
    <Button label={partner ? '수정해서 다시 신청' : '공급자 신청 보내기'} busy={write.isPending} disabled={!ready}
      onPress={() => write.mutate({ action: partner ? 'resubmit' : 'apply',
        body: { id: partner?.id, name, kind, region, introduction, contact } }, { onSuccess: done })} />
    <ErrorText error={write.error} />
  </Card>;
}

function PartnerCard({ partner }: { partner: Partner }) {
  const [business, setBusiness] = useState(false);
  const [editing, setEditing] = useState(false);
  const [managing, setManaging] = useState(false);
  const [resubmit, setResubmit] = useState(false);
  const [introduction, setIntroduction] = useState(partner.introduction);
  const [contact, setContact] = useState(partner.contact ?? '');
  const [note, setNote] = useState('');
  const [review, setReview] = useState<Partner['status']>();
  const write = usePartnerWrite();
  const [demand, setDemand] = useState(false);
  const manage = partner.status === 'APPROVED' && (partner.role === 'ADMIN' || partner.role === 'PLATFORM');
  return <Card>
    <Row style={{ flexWrap: 'wrap' }}>
      <Badge>{kindLabels[partner.kind]}</Badge>
      <Badge tone={partner.status === 'APPROVED' ? 'success' : 'warning'}>{statusLabels[partner.status]}</Badge>
      {partner.role && <T type="small">{roleLabels[partner.role]}</T>}
    </Row>
    <Heading title={partner.name} subtitle={partner.region} />
    <T>{partner.introduction}</T>
    {Boolean(partner.reviewNote) && <T>검토 의견 {partner.reviewNote}</T>}
    {partner.status === 'NEEDS_CHANGES' && partner.role !== 'PLATFORM' &&
      <Button label="수정 요청 확인" variant="secondary" onPress={() => setResubmit(!resubmit)} />}
    {resubmit && <Application partner={partner} done={() => setResubmit(false)} />}
    {partner.role === 'PLATFORM' && transitions[partner.status] && <>
      <T type="h3">운영 자격 검토</T>
      <Row style={{ flexWrap: 'wrap' }}>{transitions[partner.status]?.map((entry) =>
        <Choice key={entry} label={statusLabels[entry]} active={entry === review} onPress={() => setReview(entry)} />)}</Row>
      {review && <>
        <Field label="검토 의견" value={note} onChangeText={setNote} maxLength={500} multiline />
        <Button label="운영 자격 변경 확정" busy={write.isPending} disabled={review !== 'APPROVED' && note.trim().length < 2}
          onPress={() => write.mutate({ action: 'review', body: { id: partner.id, status: review, note } })} />
      </>}
    </>}
    {manage && <Row style={{ flexWrap: 'wrap' }}>
      <Button label={editing ? '프로필 수정 닫기' : '공급자 프로필 편집'} variant="secondary" onPress={() => setEditing(!editing)} />
      <Button label={managing ? '권한 관리 닫기' : '운영 권한 관리'} variant="secondary" onPress={() => setManaging(!managing)} />
    </Row>}
    {manage && editing && <>
      <Field label="공개 소개" value={introduction} onChangeText={setIntroduction} maxLength={1000} multiline />
      <Field label="비공개 운영 연락처" value={contact} onChangeText={setContact} maxLength={200} />
      <Button label="공급자 프로필 저장" busy={write.isPending} disabled={introduction.trim().length < 5 || contact.trim().length < 5}
        onPress={() => write.mutate({ action: 'profile', body: { id: partner.id, introduction, contact } },
          { onSuccess: () => setEditing(false) })} />
    </>}
    {manage && managing && <MemberEditor partner={partner} />}
    {partner.status === 'APPROVED' && (manage || partner.role === 'OPERATOR') && <>
      <Button label={demand ? '희망 활동 닫기' : '생활권의 희망 활동 보기'} variant="secondary" onPress={() => setDemand(!demand)} />
      {demand && <ProviderDemand partner={partner.id} />}
    </>}
    {(partner.role === 'PLATFORM' || partner.role === 'ADMIN' || partner.role === 'OPERATOR') && <>
      <Button label={business ? '사업 성과 닫기' : '고객 유입과 수수료 보기'} variant="secondary" onPress={() => setBusiness(!business)} />
      {business && <PartnerBusiness partner={partner.id} platform={partner.role === 'PLATFORM'} />}
    </>}
    <ErrorText error={write.error} />
  </Card>;
}

function MemberEditor({ partner }: { partner: Partner }) {
  const [user, setUser] = useState('');
  const [role, setRole] = useState<typeof partnerRoles.options[number]>('OPERATOR');
  const [revoke, setRevoke] = useState<string>();
  const write = usePartnerWrite();
  return <Card>
    <Heading title="공급자 소속 운영진" />
    {partner.members.map((member) => <Row key={member.id} style={{ flexWrap: 'wrap' }}>
      <T>{member.nickname} · {roleLabels[member.role]}</T>
      <Button label={revoke === member.id ? '권한 회수 확인' : member.nickname + ' 권한 회수'} variant="ghost" busy={write.isPending}
        onPress={() => revoke === member.id
          ? write.mutate({ action: 'member', body: { id: partner.id, user: member.id, role: null } }, { onSuccess: () => setRevoke(undefined) })
          : setRevoke(member.id)} />
    </Row>)}
    <Field label="운영진 계정 ID" value={user} onChangeText={setUser} maxLength={36} autoCapitalize="none" />
    <Row style={{ flexWrap: 'wrap' }}>{partnerRoles.options.map((entry) =>
      <Choice key={entry} label={roleLabels[entry]} active={role === entry} onPress={() => setRole(entry)} />)}</Row>
    <Button label="선택한 운영 권한 저장" busy={write.isPending} disabled={!programId.safeParse(user.trim()).success}
      onPress={() => write.mutate({ action: 'member', body: { id: partner.id, user: user.trim(), role } }, { onSuccess: () => setUser('') })} />
    <ErrorText error={write.error} />
  </Card>;
}
