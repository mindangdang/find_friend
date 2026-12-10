import { Redirect, router } from 'expo-router';
import { useState } from 'react';
import { Image } from 'expo-image';
import { Linking, View } from 'react-native';
import { cafePhoto } from '@/components/photos';
import { Badge, Brand, Busy, Button, Card, Choice, Empty, ErrorText, Field, Heading, Row, Screen, T, useColors } from '@/components/ui';
import { experienceReturnHref } from '@/features/experience-programs/contract';
import { marketReturnHref } from '@/features/market-experiments/contract';
import { ModeOptions } from '@/features/social-profile/SocialModeControls';
import { DemoFaceForm, LocationForm, ProfileForm } from '@/features/social-profile/ProfileForms';
import { useApp, useCommand, useData } from '@/lib/api';
import { appName, brandCopy, configured, deploymentEnvironment, interactiveAccounts, interactiveDemo, mockAccounts, mockMode } from '@/lib/config';
import type { SocialMode } from '@/lib/types';
import { externalBrowserNeeded, oauthAvailable, oauthLabels, oauthProviders, resumeDestination } from './oauth';
import { usePilotAccess } from './pilot-api';
import { PilotFaceForm, PilotIdentity, PilotPolicies } from './PilotSignup';
import { useOnboardingAuth } from './useOnboardingAuth';

export type OnboardingParams = { accounts?: string; market?: string; experience?: string; source?: string; region?: string;
  activity?: string; slot?: string; identityVerificationId?: string; oauthError?: string };

export function OnboardingScreen(params: OnboardingParams) {
  const colors = useColors();
  const { accounts } = params;
  const uid = useApp((state) => state.uid);
  const signupDestination = { ...resumeDestination(uid), ...params };
  const experience = experienceReturnHref(signupDestination);
  const market = marketReturnHref(signupDestination);
  const destination = experience ?? market ?? '/';
  const ready = useApp((state) => state.ready);
  const self = useData('self');
  const pilot = usePilotAccess(uid);
  const external = deploymentEnvironment !== 'local';
  const supportUrl = process.env.EXPO_PUBLIC_PILOT_SUPPORT_URL;
  const support = external && supportUrl?.startsWith('https://')
    ? <Button label="가입·신고·개인정보 문의" variant="ghost" onPress={() => void Linking.openURL(supportUrl)} />
    : null;
  const request = useCommand();
  const [mode, setMode] = useState<SocialMode | null>(null);
  const [started, setStarted] = useState(Boolean((experience || params.oauthError === '1') && !mockMode));
  const [editMode, setEditMode] = useState(false);
  const [consent, setConsent] = useState(false);
  const [position, setPosition] = useState<{ region: string; lat: number; lon: number }>();
  const auth = useOnboardingAuth(uid, accounts, () => { setConsent(false); setPosition(undefined); });
  const { accountPicker, busy, error, email, setEmail, code, setCode, codeSent, setCodeSent,
    setDemoMode, connectSeed, openNew, emailCode, oauthLogin, signOut } = auth;
  const publicBrowse = experience ?? market ?? '/experiences';

  if (!ready || (uid && self.isPending)) return <Screen header={false}><Busy /></Screen>;
  if (!configured) return <Screen header={false}><Empty title="서버 연결 설정이 필요해요" icon="wifi-off">
    <T color={colors.textSecondary}>로컬 Supabase와 앱 환경 설정을 확인한 뒤 앱을 다시 실행해 주세요.</T>
  </Empty></Screen>;
  if (self.error && !accountPicker) return <Screen header={false}><ErrorText error={self.error} retry={() => void self.refetch()} /></Screen>;
  if (self.data?.active && !accountPicker && (!external || pilot.data?.consented)) return <Redirect href={destination} />;
  const limited = ['RESTRICTED', 'DELETION_REQUESTED'].includes(self.data?.status ?? '');

  if (!uid || accountPicker) return <Screen header={Boolean(uid)} back={Boolean(uid)} tabbed={false} pageWidth={565}
    dock={!uid && !accountPicker && !started ? <Button label="계속하기" icon="arrow-right" onPress={() => setStarted(true)} /> : undefined}>
    <View style={{ gap: 14, paddingTop: 2 }}>
      {!uid && <Brand />}
      {!accountPicker && !started ? <>
        <Image source={cafePhoto} contentFit="cover" contentPosition="center" style={{ height: 126, width: '100%', borderRadius: 15 }}
          accessibilityLabel="카페에서 모인 동네 친구들" />
        <Heading title={brandCopy.welcomeTitle} subtitle={brandCopy.welcomeDescription} />
        <Button label="가입 전 동네 활동 둘러보기" variant="secondary" icon="compass"
          onPress={() => router.push(publicBrowse)} />
        {mockMode && <Button label="지우로 시작하기" variant="ghost" icon="arrow-up-right" busy={busy} onPress={() => connectSeed(1)} />}
        {mockMode && <Button label="다른 테스트 계정" variant="ghost" onPress={() => setDemoMode(true)} />}
        <ErrorText error={error} />
      </> : <>
      {!accountPicker && <Heading title={experience ? '활동을 신청하려면 로그인해 주세요' : `${appName} 시작하기`}
        subtitle={experience ? '로그인하거나 가입하면 보던 활동으로 돌아와요.' : undefined} />}
      {mockMode ? <Card>
        <Badge tone="attention" icon="tool">개발 환경</Badge>
        <Button label="지우로 시작하기" icon="arrow-right" busy={busy} onPress={() => connectSeed(1)} />
        <Button label="새 테스트 계정 가입" variant="secondary" icon="user-plus" disabled={busy} onPress={openNew} />
        {!accountPicker && <Button label="다른 테스트 계정" variant="ghost" onPress={() => setDemoMode(true)} />}
        {accountPicker && <>
          <T type="h3">테스트 계정으로 전환</T>
          {interactiveDemo && <T type="small">역할을 골라 신청, 운영, 재만남을 각각 체험할 수 있어요.</T>}
          <Row style={{ flexWrap: 'wrap' }}>
            {(interactiveDemo ? [...interactiveAccounts, ...mockAccounts.filter(({ slot }) => slot !== 30)] : mockAccounts)
              .map((account) => <View key={account.slot} style={{ alignItems: 'flex-start', gap: 3, paddingBottom: 5 }}>
                <Choice label={account.name}
                  active={uid === '10000000-0000-4000-8000-' + String(account.slot).padStart(12, '0')}
                  onPress={() => connectSeed(account.slot)} />
                {'role' in account && <T type="small" color={colors.textSecondary}>{String(account.role)}</T>}
              </View>)}
          </Row>
          {!accounts && <Button label="시작 화면으로 돌아가기" variant="ghost" onPress={() => setDemoMode(false)} />}
        </>}
      </Card> : external ? <Card>
        <T type="h3">로그인 수단 선택</T>
        {externalBrowserNeeded() ? <T>Safari 또는 Chrome에서 이 주소를 열어 로그인해 주세요.</T>
          : oauthAvailable() ? oauthProviders.map((provider) =>
            <Button key={provider} label={oauthLabels[provider] + '로 계속'} variant="secondary" busy={busy}
              onPress={() => oauthLogin(provider, params)} />)
          : <T>이 주소에서는 아직 파일럿 로그인을 시작할 수 없어요.</T>}
        <T type="small">로그인 후 가입 과정에서 PASS 본인인증을 진행해요.</T>
      </Card> : <Card>
        <T type="h3">이메일로 시작하기</T>
        <Field label="이메일" value={email} autoCapitalize="none" keyboardType="email-address" autoComplete="email" onChangeText={setEmail} />
        {codeSent && <Field label="이메일 인증 코드" value={code} keyboardType="number-pad" onChangeText={setCode} />}
        <Button label={codeSent ? '로그인' : '이메일 코드 받기'} icon="arrow-right" busy={busy} disabled={!email.includes('@') || (codeSent && code.length < 6)} onPress={emailCode} />
        {codeSent && <Button label="다른 이메일 사용" variant="ghost" onPress={() => { setCodeSent(false); setCode(''); }} />}
      </Card>}
      <ErrorText error={error} />
      {!accountPicker && (experience && !mockMode
        ? <Button label="활동 상세로 돌아가기" variant="ghost" onPress={() => router.replace(experience)} />
        : <Button label="시작 화면으로 돌아가기" variant="ghost" onPress={() => setStarted(false)} />)}
      </>}
      {params.oauthError === '1' ? <T accessibilityLiveRegion="polite">로그인을 완료하지 못했어요. 같은 브라우저에서 다시 시작해 주세요.</T> : null}
      {support}
    </View>
  </Screen>;

  const state = self.data;
  if (!state) return <Screen header={false}><Busy /></Screen>;
  if (external && !limited && !pilot.data) return <Screen header={false} pageWidth={565}>
    {pilot.isFetching ? <Busy /> : pilot.error ? <ErrorText error={pilot.error} retry={() => void pilot.refetch()} />
      : <Empty title="파일럿 접속 주소를 확인해 주세요" icon="lock" />}
    {support}
    <Button label="로그아웃" variant="ghost" onPress={signOut} />
  </Screen>;
  const chooseMode = (!experience && !state.socialMode) || editMode;
  const totalSteps = experience ? 5 : 6;
  const step = chooseMode ? 1 : totalSteps - (!state.terms ? 4 : !state.identity ? 3 : !state.face ? 2 : !state.region ? 1 : 0);
  return <Screen header={false} pageWidth={565}>
    <View style={{ paddingTop: 18, gap: 16 }}>
      <Brand />
      <Heading title={limited ? '계정 상태' : `${appName} 가입`} subtitle={limited ? undefined : `가입 단계 ${step} / ${totalSteps}`} />
      {limited ? <Empty title={state.status === 'RESTRICTED' ? '이용이 제한된 계정이에요' : '개인정보 삭제 요청을 접수했어요'} icon="lock" /> :
        external && pilot.data && !pilot.data.consented ? <PilotPolicies uid={uid} status={pilot.data} /> :
        chooseMode ? <View style={{ gap: 12 }}>
          <Heading title={brandCopy.welcomeTitle} />
          <ModeOptions value={mode} onChange={setMode} />
          <Button label="가입 전 동네 활동 둘러보기" variant="secondary" icon="compass"
            onPress={() => router.push(publicBrowse)} />
          <Button label="이 방식으로 계속" icon="arrow-right" disabled={!mode} busy={request.isPending} onPress={() => {
            if (mode) request.mutate({ action: 'social_preferences', body: { mode } }, { onSuccess: () => setEditMode(false) });
          }} />
        </View> : !state.terms ? <Card>
          <T type="h3">이용 조건 및 개인정보 안내</T>
          <T color={colors.textSecondary}>만 19세 이상부터 이용할 수 있어요. 본인 및 얼굴 인증이 필요하며 집 주소와 정확한 거주지 위치는 상대방에게 공개되지 않아요.</T>
          <Choice label="이용 조건과 개인정보 안내에 동의" active={consent} icon="check" onPress={() => setConsent(!consent)} />
          <Button label="동의하고 계속" disabled={!consent} busy={request.isPending} onPress={() => request.mutate({ action: 'terms' })} />
          {!experience && <Button label="모드 다시 고르기" variant="ghost" onPress={() => { setMode(state.socialMode); setEditMode(true); }} />}
        </Card> : !state.identity ? mockMode ? <Card>
          <T type="h3">PASS 휴대폰 본인인증</T>
          <T color={colors.textSecondary}>인증된 생년월일을 사용하며 직접 수정할 수 없어요.</T>
          <Button label="테스트 PASS 인증" icon="shield" busy={request.isPending}
            onPress={() => request.mutate({ action: 'mock_identity' })} />
        </Card> : <PilotIdentity uid={uid} enabled={Boolean(pilot.data?.identity)} returned={params.identityVerificationId} /> : !state.face ? mockMode ? <DemoFaceForm /> : <PilotFaceForm uid={uid} /> : !state.region ? <>
          <LocationForm onChoose={setPosition} />
          <Button label="거주지 저장" icon="map-pin" disabled={!position} busy={request.isPending}
            onPress={() => { if (position) request.mutate({ action: 'set_location', body: position }); }} />
        </> : <ProfileForm self={state} compactSignup={Boolean(experience)} />}
      <ErrorText error={error ?? request.error} />
      {support}
      <Button label={mockMode ? '나가기 · 계정 전환' : '로그아웃'} variant="ghost" onPress={signOut} />
    </View>
  </Screen>;
}
