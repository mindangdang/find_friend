import { router } from 'expo-router';
import { setStringAsync } from 'expo-clipboard';
import { useState } from 'react';
import { View } from 'react-native';
import { Avatar } from '@/components/photos';
import { Badge, Busy, Button, Card, useColors, ErrorText, Heading, NavRow, Row, Screen, T } from '@/components/ui';
import { supabase, useApp, useData } from '@/lib/api';
import { interests, interactiveDemo, pilotOrigin } from '@/lib/config';
import { detachPush } from '@/lib/push';
import { getLocalAiOrigin } from '@/features/ai/config';
import type { Self } from '@/lib/types';


export default function ProfileScreen() {
  const uid = useApp((state) => state.uid);
  const result = useData('self');
  if (result.isPending) return <Screen><Busy /></Screen>;
  if (result.error || !result.data) return <Screen><ErrorText error={result.error} retry={() => void result.refetch()} /></Screen>;
  return uid && result.data.id === uid ? <ProfileContent key={uid} self={result.data} /> : <Screen><Busy /></Screen>;
}

function ProfileContent({ self }: { self: Self }) {
  const colors = useColors();
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const [copy, setCopy] = useState<'copied' | 'failed'>();
  const demo = interactiveDemo && self.photo?.startsWith('fixture:');
  async function copyInviteId() {
    if (self.id !== useApp.getState().uid) return;
    setCopy(undefined);
    try {
      const copied = await setStringAsync(self.id, { android: { isSensitive: true } });
      if (self.id === useApp.getState().uid) setCopy(copied ? 'copied' : 'failed');
    } catch {
      if (self.id === useApp.getState().uid) setCopy('failed');
    }
  }
  async function signOut() {
    setBusy(true);
    setError(undefined);
    try {
      await detachPush();
      const { error: failure } = await supabase.auth.signOut({ scope: 'local' });
      if (failure) throw new Error('로그아웃을 완료하지 못했어요.');
    } catch (failure) { setError(failure); }
    finally { setBusy(false); }
  }
  return <Screen location={self.region}>
    <Heading title="내 정보" />
    <Card>
      <T type="h3" accessibilityRole="header">프로필</T>
      <Row style={{ gap: 13 }}><Avatar path={self.photo} name={self.nickname ?? '내'} size={72} />
        <View style={{ flex: 1, gap: 5 }}>
          <T type="h2">{self.nickname}</T>
          <T type="small" color={colors.textSecondary}>{[self.age != null ? self.age + '세' : null, self.region].filter(Boolean).join(' · ')}</T>
        </View>
      </Row>
      <Row style={{ flexWrap: 'wrap' }}>
        {self.identity && <Badge icon="shield">본인 인증 완료</Badge>}
        {self.face && <Badge icon="user-check">얼굴 확인 완료</Badge>}
      </Row>
      <Row style={{ flexWrap: 'wrap', gap: 5 }}>
        {interests.filter((interest) => self.interests.includes(interest.id)).map((interest) => <Badge key={interest.id}>{interest.label}</Badge>)}
      </Row>
      <NavRow href="/profile-edit" title="프로필 수정" icon="edit-2" />
      <Button label="프로그램 초대용 ID 복사" icon="copy" variant="ghost" onPress={() => void copyInviteId()} />
      {copy === 'copied' && <T accessibilityLiveRegion="polite">프로그램 초대용 ID를 복사했어요.</T>}
      {copy === 'failed' && <T accessibilityLiveRegion="polite">클립보드에 복사하지 못했어요. 브라우저 권한을 확인해 주세요.</T>}
    </Card>
    <Card>
      <T type="h3" accessibilityRole="header">기타</T>
      <NavRow href="/my-applications" title="신청 상황" icon="calendar" />
      <NavRow href="/activity-history" title="활동 이력" icon="clock" />
      <NavRow href="/friend-points" title="내 포인트" icon="star" />
      <NavRow href="/friends" title="내 친구" icon="users" />
    </Card>
    <Card>
      <T type="h3" accessibilityRole="header">설정 및 지원</T>
      <NavRow href="/settings?section=privacy" title="개인정보 및 안전" icon="shield" />
      <NavRow href="/settings?section=push" title="알림 설정" icon="bell" />
      <NavRow href="/settings?section=deposits" title="보증금·환불 내역" icon="credit-card" />
      <NavRow href="/settings?section=support" title="고객지원" icon="help-circle" />
      {(self.admin || self.contentOperator || self.supplierOperator) && Boolean(pilotOrigin) &&
        <NavRow href="/pilot-operations" title="운영자 인증 및 도구" icon="settings" />}
      {self.admin && !pilotOrigin && <>
        <NavRow href="/experience-operations" title="프로그램 운영" icon="settings" />
        <NavRow href="/market-admin" title="동네 수요와 운영 대기열" icon="settings" />
        <NavRow href="/moderation" title="신고·이의제기 검토" icon="shield" />
      </>}
      <ErrorText error={error} />
      <Row style={{ flexWrap: 'wrap' }}>
        <Button label="로그아웃" variant="ghost" busy={busy} onPress={() => void signOut()} />
        <Button label="회원 탈퇴 요청" variant="danger" onPress={() => router.push('/settings?section=delete')} />
      </Row>
    </Card>
    {demo && <Card>
      <T type="h3" accessibilityRole="header">개발 도구</T>
      <NavRow href="/onboarding?accounts=1" title="테스트 계정 전환" icon="users" />
      <NavRow href="/settings?section=clock" title="테스트 서버 시간 제어" icon="clock" />
      {Boolean(getLocalAiOrigin()) && <NavRow href="/ai" title="AI 대화 체험" icon="message-circle" />}
    </Card>}
  </Screen>;
}
