import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Image } from 'expo-image';
import { View } from 'react-native';
import { cafePhoto } from '@/components/photos';
import { Badge, Busy, Button, Card, Choice, colors, Empty, ErrorText, Field, Heading, Row, Screen, T } from '@/components/ui';
import { DemoFaceForm, LocationForm, ProfileForm } from '@/components/profile-form';
import { createMockAccount, signInSeedAccount, supabase, useApp, useCommand, useData } from '@/lib/api';
import { appName, configured, mockAccounts, mockMode } from '@/lib/config';
import type { Self } from '@/lib/types';

export default function Onboarding() {
  const { accounts } = useLocalSearchParams<{ accounts?: string }>();
  const uid = useApp((state) => state.uid);
  const ready = useApp((state) => state.ready);
  const self = useData<Self>('self');
  const request = useCommand();
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [codeSent, setCodeSent] = useState(false);
  const [position, setPosition] = useState<{ region: string; lat: number; lon: number }>();
  const [showAll, setShowAll] = useState(false);
  const [demoMode, setDemoMode] = useState(false);
  const [accountChanged, setAccountChanged] = useState(false);
  const accountPicker = mockMode && (accounts === '1' || demoMode);
  const pendingAction = useRef(false);

  useEffect(() => {
    if (accountChanged && self.data?.active) router.replace('/');
  }, [accountChanged, self.data?.active]);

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
    <T color={colors.muted}>로컬 Supabase와 앱 환경 설정을 확인한 뒤 앱을 다시 실행해 주세요.</T>
  </Empty></Screen>;
  if (self.error && !accountPicker) return <Screen header={false}><ErrorText error={self.error} retry={() => void self.refetch()} /></Screen>;
  if (self.data?.active && !accountPicker) return <Redirect href="/" />;
  const limited = ['RESTRICTED', 'DELETION_REQUESTED'].includes(self.data?.status ?? '');

  if (!uid || accountPicker) return <Screen header={Boolean(uid)} back={Boolean(uid)}>
    <View style={{ width: '100%', maxWidth: 580, alignSelf: 'center', gap: 18, paddingTop: 10 }}>
      <View style={{ backgroundColor: colors.deep, borderRadius: 22, overflow: 'hidden' }}>
        <Image source={cafePhoto} contentFit="cover" style={{ height: 180, width: '100%' }} accessibilityLabel="카페에서 모인 동네 친구들" />
        <View style={{ padding: 20, gap: 8 }}>
          <Badge tone="warm" icon="map-pin">{appName}</Badge>
          <T type="title" color="white">채팅 친구 말고, 진짜 친구.</T>
          <T color="#e4f3e7">같은 동네에서 관심사가 통하는 사람들과 만나보세요.</T>
        </View>
      </View>
      {mockMode ? <Card>
        <Badge tone="warm" icon="tool">개발 환경</Badge>
        <Button label="지우로 시작하기" icon="arrow-right" busy={busy} onPress={() => connectSeed(1)} />
        <Button label="새 테스트 계정 가입" variant="secondary" icon="user-plus" disabled={busy} onPress={openNew} />
        {!accountPicker && <Button label="다른 테스트 계정" variant="ghost" onPress={() => setDemoMode(true)} />}
        {accountPicker && <>
          <T type="h3">테스트 계정으로 전환</T>
          <Row style={{ flexWrap: 'wrap' }}>
            {mockAccounts.slice(0, showAll ? 30 : 4).map((name, index) => <Choice key={name} label={name}
              active={uid === '10000000-0000-4000-8000-' + String(index + 1).padStart(12, '0')} onPress={() => connectSeed(index + 1)} />)}
          </Row>
          <Button label={showAll ? '계정 목록 접기' : '가상 계정 30개 보기'} variant="ghost" compact onPress={() => setShowAll(!showAll)} />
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
    </View>
  </Screen>;

  const state = self.data;
  if (!state) return <Screen header={false}><Busy /></Screen>;
  const step = !state.terms ? 1 : !state.identity ? 2 : !state.face ? 3 : !state.region ? 4 : 5;
  return <Screen header={false}>
    <View style={{ paddingTop: 26, maxWidth: 640, width: '100%', alignSelf: 'center', gap: 16 }}>
      <Heading title={limited ? '계정 상태' : '동네친구 가입'} subtitle={limited ? undefined : `가입 단계 ${step} / 5`} />
      {limited ? <Empty title={state.status === 'RESTRICTED' ? '이용이 제한된 계정이에요' : '개인정보 삭제 요청을 접수했어요'} icon="lock" /> :
        !state.terms ? <Card>
          <T type="h3">이용 조건 및 개인정보 안내</T>
          <T color={colors.muted}>만 19세 이상부터 이용할 수 있어요. 본인 및 얼굴 인증이 필요하며 집 주소와 정확한 거주지 위치는 상대방에게 공개되지 않아요.</T>
          <Choice label="이용 조건과 개인정보 안내에 동의" active={consent} icon="check" onPress={() => setConsent(!consent)} />
          <Button label="동의하고 계속" disabled={!consent} busy={request.isPending} onPress={() => request.mutate({ action: 'terms' })} />
        </Card> : !state.identity ? <Card>
          <T type="h3">PASS 휴대폰 본인인증</T>
          <T color={colors.muted}>인증된 생년월일을 사용하며 직접 수정할 수 없어요.</T>
          {mockMode ? <Button label="테스트 PASS 인증" icon="shield" busy={request.isPending}
            onPress={() => request.mutate({ action: 'mock_identity' })} /> : <T>PASS 인증 사업자 연결을 준비하고 있어요.</T>}
        </Card> : !state.face ? mockMode ? <DemoFaceForm /> : <Card>
          <T type="h3">신분증·얼굴 확인 및 프로필 사진 대조</T><T>얼굴 인증 사업자 연결을 준비하고 있어요.</T>
        </Card> : !state.region ? <>
          <LocationForm onChoose={setPosition} />
          <Button label="거주지 저장" icon="map-pin" disabled={!position} busy={request.isPending}
            onPress={() => request.mutate({ action: 'set_location', body: position })} />
        </> : <ProfileForm self={state} onSaved={() => router.replace('/')} />}
      <ErrorText error={error ?? request.error} />
      <Button label={mockMode ? '나가기 · 계정 전환' : '로그아웃'} variant="ghost" onPress={() => void run(async () => {
        const { error: signout } = await supabase.auth.signOut({ scope: 'local' });
        if (signout) throw new Error('로그아웃을 완료하지 못했어요.');
      })} />
    </View>
  </Screen>;
}
