import { ContactPrivacy } from '@/features/contact-privacy/ContactPrivacy';
import { LifestyleSettings } from '@/features/social-profile/ProfileDetails';
import { PreferenceSettings } from '@/features/discovery/PreferenceSettings';
import { TransitConsent } from '@/features/discovery/TransitConsent';
import { ExperiencePreferences } from '@/features/experiences/Preferences';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Badge, Busy, Button, Card, useColors, Empty, ErrorText, Heading, NavRow, Row, Screen, T } from '@/components/ui';
import { InviteToggle, ModeOptions } from '@/components/social-mode';
import { DemoFaceForm, LocationForm, ProfileForm } from '@/components/profile-form';
import { useCommand, useData } from '@/lib/api';
import { mockMode, supportsPush } from '@/lib/config';
import { dateLabel, depositLabels, won } from '@/lib/format';
import { enablePush } from '@/lib/push';
import type { SocialMode } from '@/lib/types';

export default function Settings() {
  const colors = useColors();
  const { section } = useLocalSearchParams<{ section: string }>();
  const self = useData('self');
  const update = useCommand();
  const deposits = useData('deposits', {}, section === 'deposits');
  const blocks = useData('blocks', {}, section === 'blocks');
  const [chosenMode, chooseMode] = useState<SocialMode>();
  const [confirm, setConfirm] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushError, setPushError] = useState<unknown>();
  const [pushEnabled, setPushEnabled] = useState(false);
  if (self.isPending) return <Screen back><Busy /></Screen>;
  if (self.error || !self.data) return <Screen back><ErrorText error={self.error} retry={() => void self.refetch()} /></Screen>;
  const data = self.data;
  async function register() {
    setPushBusy(true);
    setPushError(undefined);
    try { await enablePush(); setPushEnabled(true); await self.refetch(); }
    catch (error) { setPushError(error); }
    finally { setPushBusy(false); }
  }
  return <Screen back>
    {section === 'social' ? <>
      <Heading title="친구 모드" subtitle="모드를 바꿔도 가입한 그룹, 기존 초대, 약속과 보증금 기록은 유지돼요." />
      <ModeOptions value={chosenMode ?? data.socialMode} onChange={chooseMode} />
      <Button label="모드 저장" icon="check" disabled={!chosenMode || chosenMode === data.socialMode} busy={update.isPending}
        onPress={() => update.mutate({ action: 'social_preferences', body: { mode: chosenMode } }, { onSuccess: () => chooseMode(undefined) })} />
      {data.socialMode === 'I' && <Card>
        <InviteToggle value={data.acceptingInvites} disabled={update.isPending}
          onChange={(acceptingInvites) => update.mutate({ action: 'social_preferences', body: { acceptingInvites } })} />
        <T type="small" color={colors.textSecondary}>수신을 멈춰도 이미 받은 초대에 응답할 수 있어요.</T>
      </Card>}
    </> : section === 'profile' ? <><Heading title="프로필과 관심사 수정" /><ProfileForm self={data} /></> :
      section === 'privacy' ? <><Heading title="개인정보 및 안전" /><Card>
        <NavRow href="/settings?section=contacts" title="지인 차단" icon="shield" subtitle="전화번호로 서로의 친구 탐색을 제한해요." />
        <NavRow href="/settings?section=blocks" title="차단한 사용자" icon="slash" />
      </Card></> :
      section === 'contacts' ? <ContactPrivacy /> :
      section === 'lifestyle' ? <><Heading title="생활 패턴과 만남 기록" subtitle="원하는 항목만 입력하고 각각 공개 범위를 골라요." /><LifestyleSettings /></> :
      section === 'recommendation' ? <PreferenceSettings /> :
      section === 'face' ? <><Heading title="사진 변경과 얼굴 재인증" subtitle="사진을 교체할 때마다 새 사진으로 얼굴 대조를 진행해요." />
        {mockMode ? <DemoFaceForm current={data.photo} /> : <Empty title="얼굴 인증 사업자 연결 대기 중" icon="user-check" />}</> :
      section === 'location' ? <><Heading title="거주 지역 변경" /><LocationForm initialRegion={data.region ?? ''}
        onChoose={(position) => { if (!update.isPending) update.mutate({ action: 'set_location', body: position }); }} />
        {update.isSuccess && <T color={colors.textPrimary}>거주 지역을 저장했어요.</T>}
        {data.active && !mockMode && <TransitConsent uid={data.id} />}</> :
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
      section === 'push' ? <><Heading title="알림 설정" /><Card>
        <T color={colors.textSecondary}>받은 초대와 그룹 메시지는 앱의 알림함에서 확인할 수 있어요.</T>
        <T color={colors.textSecondary}>푸시 수신을 끄면 새 희망 활동이 열릴 때 받는 알림도 꺼져요.</T>
        {!supportsPush && <T color={colors.textSecondary}>기기 푸시는 EAS 프로젝트가 연결된 모바일 빌드에서 등록할 수 있어요.</T>}
        {pushEnabled && <Badge icon="check">이 기기 등록됨</Badge>}
        <Badge tone="neutral">푸시 수신 {data.notificationsEnabled ? '허용' : '꺼짐'}</Badge>
        {supportsPush && <Button label="이 기기 푸시 등록" icon="bell" busy={pushBusy} onPress={() => void register()} />}
        <Button label={data.notificationsEnabled ? '푸시 알림 끄기' : '푸시 수신 허용'} variant="ghost" disabled={update.isPending}
          onPress={() => update.mutate({ action: 'notifications_settings', body: { enabled: !data.notificationsEnabled } },
            { onSuccess: () => { if (data.notificationsEnabled) setPushEnabled(false); } })} />
        <ErrorText error={pushError} />
      </Card><ExperiencePreferences /></> :
      section === 'clock' && mockMode ? <><Heading title="테스트 서버 시간" subtitle="변경한 시간은 로컬 테스트 계정 전체에 적용돼요." />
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
