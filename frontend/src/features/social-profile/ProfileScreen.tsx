import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { Avatar } from '@/components/photos';
import { Badge, Busy, Button, Card, useColors, ErrorText, Heading, NavRow, Row, Screen, T } from '@/components/ui';
import { supabase, useApp, useData } from '@/lib/api';
import { interests, mockMode, pilotOrigin } from '@/lib/config';
import { PointLink } from '@/features/friend-groups/PointWallet';
import { detachPush } from '@/lib/push';


export default function ProfileScreen() {
  const colors = useColors();
  const uid = useApp((state) => state.uid);
  const result = useData('self');
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const [inviteId, setInviteId] = useState(false);
  if (result.isPending) return <Screen><Busy /></Screen>;
  if (result.error || !result.data) return <Screen><ErrorText error={result.error} retry={() => void result.refetch()} /></Screen>;
  const self = result.data;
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
    <View style={{ gap: 12 }}>
      <Row style={{ gap: 13 }}><Avatar path={self.photo} name={self.nickname ?? '내'} size={72} />
        <View style={{ flex: 1, gap: 5 }}><T type="h2">{self.nickname}</T><T type="small" color={colors.textSecondary}>{self.age}세 · {self.region}</T></View>
      </Row>
      <Row style={{ flexWrap: 'wrap' }}><Badge icon="shield">본인 인증 완료</Badge><Badge icon="user-check">얼굴 확인 완료</Badge></Row>
      <Row style={{ flexWrap: 'wrap', gap: 5 }}>
        {interests.filter((interest) => self.interests.includes(interest.id)).map((interest) => <Badge key={interest.id}>{interest.label}</Badge>)}
      </Row>
    </View>
    <PointLink />
    <NavRow href="/meetings" title="신청과 내 활동" icon="calendar" />
    <NavRow href="/connections" title="내 친구와 약속" icon="users" />
    <Card>
      <T type="h3" accessibilityRole="header">프로필</T>
      <NavRow href="/settings?section=profile" title="프로필과 관심사 수정" icon="edit-2" />
      <NavRow href="/settings?section=lifestyle" title="생활 패턴과 만남 기록" icon="user-check" />
      <NavRow href="/settings?section=face" title="사진 변경과 얼굴 재인증" icon="camera" />
      <NavRow href="/settings?section=location" title="거주 지역 변경" icon="map-pin" />
    </Card>
    <Card>
      <T type="h3" accessibilityRole="header">친구와 추천</T>
      <NavRow href="/people-settings" title="1:1 제안과 프로필 공개" icon="eye" />
      <NavRow href="/meet-together-settings" title="발견과 약속 공개" icon="eye" />
      <NavRow href="/settings?section=social" title="친구 모드와 초대 수신" icon="repeat" subtitle={self.socialMode === 'E' ? 'E 모드 · 먼저 다가가기' :
        self.socialMode === 'I' ? `I 모드 · 초대 수신 ${self.acceptingInvites ? '중' : '일시 중지'}` : '모드를 골라 주세요.'} />
      <NavRow href="/settings?section=recommendation" title="친구 추천 조건" icon="sliders" />
    </Card>
    <Card>
      <T type="h3" accessibilityRole="header">개인정보와 알림</T>
      <NavRow href="/settings?section=privacy" title="개인정보 및 안전" icon="shield" />
      <NavRow href="/settings?section=push" title="알림 설정" icon="bell" />
    </Card>
    <Card>
      <T type="h3" accessibilityRole="header">지원과 보증금</T>
      <NavRow href="/settings?section=deposits" title="보증금·환불 내역" icon="credit-card" />
      <NavRow href="/settings?section=support" title="고객지원" icon="help-circle" />
      <NavRow href="/experience-partners" title="공급자 신청과 운영" icon="settings" />
      {Boolean(uid) && <>
        <Button label={inviteId ? '프로그램 초대용 ID 닫기' : '프로그램 초대용 ID 보기'} icon="user-plus" variant="ghost"
          onPress={() => setInviteId(!inviteId)} />
        {inviteId && <>
          <T type="small">초대를 받으려는 프로그램의 운영자에게만 전달하세요.</T>
          <T selectable>{uid}</T>
        </>}
      </>}
      {(self.admin || self.contentOperator || self.supplierOperator) && Boolean(pilotOrigin) &&
        <NavRow href="/pilot-operations" title="운영자 인증 및 도구" icon="settings" />}
      {self.admin && !pilotOrigin && <>
        <NavRow href="/experience-operations" title="프로그램 운영" icon="settings" />
        <NavRow href="/market-admin" title="동네 수요와 운영 대기열" icon="settings" />
        <NavRow href="/moderation" title="신고·이의제기 검토" icon="shield" />
      </>}
    </Card>
    {mockMode && <Card>
      <Badge tone="attention" icon="tool">개발 도구</Badge>
      <NavRow href="/onboarding?accounts=1" title="테스트 계정 전환" icon="users" />
      <NavRow href="/settings?section=clock" title="테스트 서버 시간 제어" icon="clock" />
    </Card>}
    <ErrorText error={error} />
    <Row style={{ flexWrap: 'wrap' }}>
      <Button label="로그아웃" variant="ghost" busy={busy} onPress={() => void signOut()} />
      <Button label="회원 탈퇴 요청" variant="danger" onPress={() => router.push('/settings?section=delete')} />
    </Row>
  </Screen>;
}
