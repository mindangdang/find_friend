import { ContactPrivacy } from '@/features/contact-privacy/ContactPrivacy';
import { LifestyleSettings } from '@/features/social-profile/ProfileDetails';
import { TransitConsent } from '@/features/discovery/TransitConsent';
import { OAuthAccountSettings } from './OAuthAccountSettings';
import { PilotEmailPreference } from './PilotEmailPreference';
import { PilotIdentity, PolicyLinks } from './PilotSignup';
import { usePilotAccess } from './pilot-api';
import { PushSettings } from './PushSettings';
import { Redirect, router } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { Badge, Busy, Button, Card, useColors, Empty, ErrorText, Heading, NavRow, Row, Screen, T } from '@/components/ui';
import { useCommand, useData } from '@/lib/api';
import { interactiveDemo, mockMode, pilotOrigin } from '@/lib/config';
import { dateLabel, depositLabels, won } from '@/lib/format';

export type SettingsParams = { section: string; identityVerificationId?: string; oauthError?: string };

export function SettingsScreen({ section, identityVerificationId, oauthError, contactSettings }: SettingsParams & { contactSettings: ReactNode }) {
  const colors = useColors();
  const self = useData('self');
  const pilot = usePilotAccess(section === 'privacy' ? self.data?.id ?? null : null);
  const update = useCommand();
  const deposits = useData('deposits', {}, section === 'deposits');
  const blocks = useData('blocks', {}, section === 'blocks');
  const [confirm, setConfirm] = useState(false);
  if (self.isPending) return <Screen back><Busy /></Screen>;
  if (self.error || !self.data) return <Screen back><ErrorText error={self.error} retry={() => void self.refetch()} /></Screen>;
  const data = self.data;
  if (section === 'profile') return <Redirect href="/profile-edit" />;
  if (section === 'location') return <Redirect href="/activity-region" />;
  if (section === 'face') return <Redirect href="/photo-change" />;
  if (section === 'social' || section === 'recommendation' || section === 'clock' && !(interactiveDemo && data.photo?.startsWith('fixture:')))
    return <Redirect href="/me" />;
  return <Screen back>
    {section === 'privacy' ? <><Heading title="개인정보 및 안전" /><Card>
        <NavRow href="/settings?section=contacts" title="지인 차단" icon="shield" subtitle="전화번호로 친구 목록과 개인 대화의 노출을 제한해요." />
        {pilotOrigin ? <NavRow href="/settings?section=phone" title="인증된 전화번호 변경" icon="shield" /> : null}
        <NavRow href="/settings?section=blocks" title="차단한 사용자" icon="slash" />
        <NavRow href="/settings?section=lifestyle" title="생활 패턴 공개 범위" icon="eye" />
        {pilot.data && <PolicyLinks status={pilot.data} />}
      </Card>
        {data.active && !mockMode && <TransitConsent uid={data.id} />}
        {oauthError === '1' ? <T accessibilityLiveRegion="polite">로그인 수단 확인을 완료하지 못했어요. 다시 시도해 주세요.</T> : null}
        <OAuthAccountSettings uid={data.id} />
        {contactSettings ? <Card>{contactSettings}</Card> : null}</> :
      section === 'phone' && pilotOrigin ? <><Heading title="인증된 전화번호 변경" />
        <PilotIdentity uid={data.id} enabled returned={identityVerificationId} phoneChange /></> :
      section === 'contacts' ? <ContactPrivacy /> :
      section === 'lifestyle' ? <><Heading title="생활 패턴과 만남 기록" subtitle="원하는 항목만 입력하고 각각 공개 범위를 골라요." /><LifestyleSettings /></> :
      section === 'deposits' ? <><Heading title="보증금·환불 내역" />
        {deposits.isPending ? <Busy /> : deposits.error ? <ErrorText error={deposits.error} retry={() => void deposits.refetch()} /> :
          !deposits.data?.length ? <Empty title="아직 보증금 내역이 없어요" icon="credit-card" /> : deposits.data.map((item) =>
            <Card key={item.id}>
              <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}><T type="h3">{item.title}</T><Badge tone={item.status === 'UNDER_REVIEW' ? 'attention' : 'strong'}>{depositLabels[item.status]}</Badge></Row>
              <T color={colors.textSecondary}>{won(item.amount)}{item.dispute ? ` · 이의제기 ${item.dispute === 'OPEN' ? '검토 중' : item.dispute === 'RESOLVED' ? '처리 완료' : '기각'}` : ''}</T>
              {item.status === 'UNDER_REVIEW' && !item.dispute && <Button label="이의제기" variant="ghost" compact
                onPress={() => router.push({ pathname: '/dispute', params: { id: item.meetingId, version: String(item.version) } })} />}
            </Card>)}</> :
      section === 'blocks' ? <><Heading title="차단한 사용자" />
        {blocks.isPending ? <Busy /> : blocks.error ? <ErrorText error={blocks.error} retry={() => void blocks.refetch()} /> :
          !blocks.data?.length ? <Empty title="차단한 사용자가 없어요" icon="slash" /> : <Card>
            {blocks.data.map((item) => <Row key={item.id} style={{ justifyContent: 'space-between' }}><T>{item.name}</T>
              <Button label="차단 해제" variant="ghost" compact disabled={update.isPending} onPress={() => update.mutate({ action: 'unblock', body: { userId: item.id } })} /></Row>)}
          </Card>}</> :
      section === 'push' ? <><PushSettings enabled={data.notificationsEnabled} refreshSelf={self.refetch} />
      {!mockMode && <PilotEmailPreference uid={data.id} />}</> :
      section === 'clock' ? <><Heading title="테스트 서버 시간" subtitle="변경한 시간은 로컬 테스트 계정 전체에 적용돼요." />
        <Card>
          <T type="h3">{dateLabel(data.now)}</T>
          <Button label="1시간 진행" variant="secondary" icon="clock" disabled={update.isPending} onPress={() => update.mutate({ action: 'clock', body: { minutes: 60 } })} />
          <Button label="15일 진행" variant="secondary" icon="clock" disabled={update.isPending} onPress={() => update.mutate({ action: 'clock', body: { minutes: 21600 } })} />
          <Button label="현재 시간 복원" variant="ghost" icon="refresh-cw" disabled={update.isPending} onPress={() => update.mutate({ action: 'clock', body: { reset: true } })} />
        </Card></> :
      section === 'delete' ? <><Heading title="회원 탈퇴 및 개인정보 삭제 요청" /><Card>
        <T color={colors.textSecondary}>요청하면 계정 이용이 중지돼요. 운영자가 처리 기준에 따라 개인정보를 검토하고 삭제합니다.</T>
        <Button label={confirm ? '탈퇴 및 삭제 요청 확인' : '탈퇴 및 삭제 요청'} variant="danger" busy={update.isPending}
          onPress={() => confirm ? update.mutate({ action: 'delete_request' }, { onSuccess: () => router.replace('/') }) : setConfirm(true)} />
      </Card></> : <><Heading title="고객지원" /><Card>
        <T type="h3">보증금이나 체크인에 문제가 있나요?</T>
        <T color={colors.textSecondary}>심사 중인 보증금은 보증금 내역에서 이의제기를 제출할 수 있어요.</T>
        <Button label="보증금 내역 열기" variant="secondary" onPress={() => router.push('/settings?section=deposits')} />
        <T type="h3">불편한 사용자나 메시지</T>
        <T color={colors.textSecondary}>프로필, 그룹 설정, 메시지의 신고 버튼을 이용해 주세요.</T>
      </Card></>}
    <ErrorText error={update.error} />
  </Screen>;
}
