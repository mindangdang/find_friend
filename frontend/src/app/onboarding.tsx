import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Image } from 'expo-image';
import { View } from 'react-native';
import { cafePhoto } from '@/components/photos';
import { Badge, Brand, Busy, Button, Card, Choice, Empty, ErrorText, Field, Heading, Row, Screen, T, useColors } from '@/components/ui';
import { experienceHref, experienceReturnHref, v81Enabled } from '@/features/experience-programs/contract';
import { marketReturnHref } from '@/features/v7-market/contract';
import { v7Enabled } from '@/features/meeting-opportunities/config';
import { ModeOptions } from '@/components/social-mode';
import { DemoFaceForm, LocationForm, ProfileForm } from '@/components/profile-form';
import { command, createMockAccount, queryClient, signInSeedAccount, supabase, useApp, useCommand, useData } from '@/lib/api';
import { appName, brandCopy, configured, mockAccounts, mockMode } from '@/lib/config';
import type { SocialMode } from '@/lib/types';

export default function Onboarding() {
  const colors = useColors();
  const params = useLocalSearchParams<{ accounts?: string; market?: string; experience?: string; region?: string; activity?: string; slot?: string }>();
  const { accounts } = params;
  const experience = experienceReturnHref(params);
  const destination = experience ?? marketReturnHref(params) ?? '/';
  const uid = useApp((state) => state.uid);
  const ready = useApp((state) => state.ready);
  const self = useData('self');
  const request = useCommand();
  const [mode, setMode] = useState<SocialMode | null>(null);
  const [started, setStarted] = useState(false);
  const [editMode, setEditMode] = useState(false);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [codeSent, setCodeSent] = useState(false);
  const [position, setPosition] = useState<{ region: string; lat: number; lon: number }>();
  const [demoMode, setDemoMode] = useState(false);
  const [accountChanged, setAccountChanged] = useState(false);
  const accountPicker = mockMode && (accounts === '1' || demoMode);
  const pendingAction = useRef(false);

  const market = marketReturnHref(params);
  const marketRegion = market?.params.region;
  const marketActivity = market?.params.activity;
  const marketSlot = market?.params.slot;
  const hasMarketReturn = Boolean(market);
  const returnId = experience?.params.id;
  const publicBrowse = market ?? (v81Enabled ? '/experiences' : '/try-together');
  useEffect(() => {
    if (accountChanged && self.data?.active) router.replace(returnId ? experienceHref(returnId) : hasMarketReturn
      ? { pathname: '/try-together', params: { region: marketRegion, activity: marketActivity, slot: marketSlot } } : '/');
  }, [accountChanged, self.data?.active, hasMarketReturn, marketRegion, marketActivity, marketSlot, returnId]);

  async function run(work: () => Promise<void>) {
    if (pendingAction.current) return;
    pendingAction.current = true;
    setBusy(true);
    setError(undefined);
    try { await work(); }
    catch (reason) { setError(reason); }
    finally { pendingAction.current = false; setBusy(false); }
  }
  function connectSeed(slot: number) {
    void run(async () => {
      await signInSeedAccount(slot);
      setDemoMode(false);
      setAccountChanged(true);
      if (accounts) router.setParams({ accounts: undefined });
    });
  }
  function openNew() {
    void run(async () => {
      if (uid) await supabase.auth.signOut({ scope: 'local' });
      await createMockAccount();
      if (mode) {
        await command({ action: 'social_preferences', body: { mode } });
        await queryClient.invalidateQueries({ queryKey: [useApp.getState().uid, 'self'] });
      }
      setDemoMode(false); setAccountChanged(false); setConsent(false); setPosition(undefined);
      if (accounts) router.setParams({ accounts: undefined });
    });
  }
  function emailCode() {
    void run(async () => {
      const { error: issue } = codeSent ? await supabase.auth.verifyOtp({ email: email.trim(), token: code.trim(), type: 'email' })
        : await supabase.auth.signInWithOtp({ email: email.trim() });
      if (issue) throw new Error('이메일 주소와 로그인 코드를 확인해 주세요.');
      setCodeSent(true);
    });
  }

  if (!ready || (uid && self.isPending)) return <Screen header={false}><Busy /></Screen>;
  if (!configured) return <Screen header={false}><Empty title="서버 연결 설정이 필요해요" icon="wifi-off">
    <T color={colors.textSecondary}>로컬 Supabase와 앱 환경 설정을 확인한 뒤 앱을 다시 실행해 주세요.</T>
  </Empty></Screen>;
  if (self.error && !accountPicker) return <Screen header={false}><ErrorText error={self.error} retry={() => void self.refetch()} /></Screen>;
  if (self.data?.active && !accountPicker) return <Redirect href={destination} />;
  const limited = ['RESTRICTED', 'DELETION_REQUESTED'].includes(self.data?.status ?? '');

  if (!uid || accountPicker) return <Screen header={Boolean(uid)} back={Boolean(uid)} tabbed={false} pageWidth={565}
    dock={!uid && !accountPicker && !started ? <Button label="계속하기" icon="arrow-right" disabled={!v7Enabled && !mode} onPress={() => setStarted(true)} /> : undefined}>
    <View style={{ gap: 14, paddingTop: 2 }}>
      {!uid && <Brand />}
      {!accountPicker && !started ? <>
        <Image source={cafePhoto} contentFit="cover" contentPosition="center" style={{ height: 126, width: '100%', borderRadius: 15 }}
          accessibilityLabel="카페에서 모인 동네 친구들" />
        <Heading title={brandCopy.welcomeTitle} subtitle={brandCopy.welcomeDescription} />
        {!v7Enabled && <ModeOptions value={mode} onChange={setMode} />}
        {v7Enabled && <Button label="가입 전 동네 활동 둘러보기" variant="secondary" icon="compass"
          onPress={() => router.push(publicBrowse)} />}
        {mockMode && <Button label="지우로 시작하기" variant="ghost" icon="arrow-up-right" busy={busy} onPress={() => connectSeed(1)} />}
        {mockMode && <Button label="다른 테스트 계정" variant="ghost" onPress={() => setDemoMode(true)} />}
        <ErrorText error={error} />
      </> : <>
      {!accountPicker && <Heading title={`${appName} 시작하기`} subtitle={mode ? `${mode} 모드 · 모드는 나중에도 바꿀 수 있어요.` : undefined} />}
      {mockMode ? <Card>
        <Badge tone="attention" icon="tool">개발 환경</Badge>
        <Button label="지우로 시작하기" icon="arrow-right" busy={busy} onPress={() => connectSeed(1)} />
        <Button label="새 테스트 계정 가입" variant="secondary" icon="user-plus" disabled={busy} onPress={openNew} />
        {!accountPicker && <Button label="다른 테스트 계정" variant="ghost" onPress={() => setDemoMode(true)} />}
        {accountPicker && <>
          <T type="h3">테스트 계정으로 전환</T>
          <Row style={{ flexWrap: 'wrap' }}>
            {mockAccounts.map(({ slot, name }) => <Choice key={slot} label={name}
              active={uid === '10000000-0000-4000-8000-' + String(slot).padStart(12, '0')} onPress={() => connectSeed(slot)} />)}
          </Row>
          {!accounts && <Button label="시작 화면으로 돌아가기" variant="ghost" onPress={() => setDemoMode(false)} />}
        </>}
      </Card> : <Card>
        <T type="h3">이메일로 시작하기</T>
        <Field label="이메일" value={email} autoCapitalize="none" keyboardType="email-address" autoComplete="email" onChangeText={setEmail} />
        {codeSent && <Field label="이메일 인증 코드" value={code} keyboardType="number-pad" onChangeText={setCode} />}
        <Button label={codeSent ? '로그인' : '이메일 코드 받기'} icon="arrow-right" busy={busy} disabled={!email.includes('@') || (codeSent && code.length < 6)} onPress={emailCode} />
        {codeSent && <Button label="다른 이메일 사용" variant="ghost" onPress={() => { setCodeSent(false); setCode(''); }} />}
      </Card>}
      <ErrorText error={error} />
      {!accountPicker && <Button label="모드 다시 고르기" variant="ghost" onPress={() => setStarted(false)} />}
      </>}
    </View>
  </Screen>;

  const state = self.data;
  if (!state) return <Screen header={false}><Busy /></Screen>;
  const chooseMode = !state.socialMode || editMode;
  const step = chooseMode ? 1 : !state.terms ? 2 : !state.identity ? 3 : !state.face ? 4 : !state.region ? 5 : 6;
  return <Screen header={false} pageWidth={565}>
    <View style={{ paddingTop: 18, gap: 16 }}>
      <Brand />
      <Heading title={limited ? '계정 상태' : `${appName} 가입`} subtitle={limited ? undefined : `가입 단계 ${step} / 6`} />
      {limited ? <Empty title={state.status === 'RESTRICTED' ? '이용이 제한된 계정이에요' : '개인정보 삭제 요청을 접수했어요'} icon="lock" /> :
        chooseMode ? <View style={{ gap: 12 }}>
          <Heading title={brandCopy.welcomeTitle} />
          {!v7Enabled && <ModeOptions value={mode} onChange={setMode} />}
        {v7Enabled && <Button label="가입 전 동네 활동 둘러보기" variant="secondary" icon="compass"
          onPress={() => router.push(publicBrowse)} />}
          <Button label="이 방식으로 계속" icon="arrow-right" disabled={!mode} busy={request.isPending} onPress={() => {
            if (mode) request.mutate({ action: 'social_preferences', body: { mode } }, { onSuccess: () => setEditMode(false) });
          }} />
        </View> : !state.terms ? <Card>
          <T type="h3">이용 조건 및 개인정보 안내</T>
          <T color={colors.textSecondary}>만 19세 이상부터 이용할 수 있어요. 본인 및 얼굴 인증이 필요하며 집 주소와 정확한 거주지 위치는 상대방에게 공개되지 않아요.</T>
          <Choice label="이용 조건과 개인정보 안내에 동의" active={consent} icon="check" onPress={() => setConsent(!consent)} />
          <Button label="동의하고 계속" disabled={!consent} busy={request.isPending} onPress={() => request.mutate({ action: 'terms' })} />
          <Button label="모드 다시 고르기" variant="ghost" onPress={() => { setMode(state.socialMode); setEditMode(true); }} />
        </Card> : !state.identity ? <Card>
          <T type="h3">PASS 휴대폰 본인인증</T>
          <T color={colors.textSecondary}>인증된 생년월일을 사용하며 직접 수정할 수 없어요.</T>
          {mockMode ? <Button label="테스트 PASS 인증" icon="shield" busy={request.isPending}
            onPress={() => request.mutate({ action: 'mock_identity' })} /> : <T>PASS 인증 사업자 연결을 준비하고 있어요.</T>}
        </Card> : !state.face ? mockMode ? <DemoFaceForm /> : <Card>
          <T type="h3">얼굴과 프로필 사진 인증</T><T>얼굴 인증 사업자 연결을 준비하고 있어요.</T>
        </Card> : !state.region ? <>
          <LocationForm onChoose={setPosition} />
          <Button label="거주지 저장" icon="map-pin" disabled={!position} busy={request.isPending}
            onPress={() => { if (position) request.mutate({ action: 'set_location', body: position }); }} />
        </> : <ProfileForm self={state} onSaved={() => router.replace(destination)} />}
      <ErrorText error={error ?? request.error} />
      <Button label={mockMode ? '나가기 · 계정 전환' : '로그아웃'} variant="ghost" onPress={() => void run(async () => {
        const { error: signout } = await supabase.auth.signOut({ scope: 'local' });
        if (signout) throw new Error('로그아웃을 완료하지 못했어요.');
      })} />
    </View>
  </Screen>;
}
