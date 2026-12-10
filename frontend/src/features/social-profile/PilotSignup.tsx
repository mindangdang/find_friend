import { useMutation, useQuery } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { launchCameraAsync, launchImageLibraryAsync, requestCameraPermissionsAsync, type ImagePickerAsset } from 'expo-image-picker';
import { useEffect, useRef, useState } from 'react';
import { Linking, Platform, View } from 'react-native';
import { z } from 'zod';
import { Badge, Button, Card, Choice, ErrorText, Row, T } from '@/components/ui';
import { rpcOutput } from '@/infrastructure/supabase/rpc';
import { loadPortOne } from '@/lib/portone';
import { confirmed, refreshPilot, verification, type PilotStatus } from './pilot-api';

export function PilotPolicies({ uid, status }: { uid: string; status: PilotStatus }) {
  const [accepted, setAccepted] = useState(false);
  const consent = useMutation({
    mutationFn: () => rpcOutput('pilot_access', 'consent', { version: status.policyVersion, agreed: true }, confirmed),
    onSuccess: () => refreshPilot(uid),
  });
  return <Card>
    <T type="h3">이용약관 및 개인정보 처리방침</T>
    <T>만 19세 이상부터 가입할 수 있어요. 가입에 필요한 본인인증과 프로필 사진 사용 범위를 확인해 주세요.</T>
    {status.termsUrl && status.privacyUrl && status.policyVersion ? <>
      <PolicyLinks status={status} />
      <Choice active={accepted} icon="check" label="이용약관과 개인정보 처리방침에 동의" onPress={() => setAccepted(!accepted)} />
      <Button label="동의하고 계속" disabled={!accepted} busy={consent.isPending} onPress={() => consent.mutate()} />
    </> : <T>이용 정책을 준비하고 있어요. 정책이 게시되면 가입할 수 있어요.</T>}
    <ErrorText error={consent.error} />
  </Card>;
}

export function PolicyLinks({ status }: { status: PilotStatus }) {
  const { termsUrl, privacyUrl } = status;
  return <Row style={{ flexWrap: 'wrap' }}>
    {termsUrl ? <Button label="이용약관" variant="ghost" onPress={() => void Linking.openURL(termsUrl)} /> : null}
    {privacyUrl ? <Button label="개인정보 처리방침" variant="ghost" onPress={() => void Linking.openURL(privacyUrl)} /> : null}
  </Row>;
}

const identityRequest = z.object({ storeId: z.string(), channelKey: z.string(), identityVerificationId: z.string(), redirectUrl: z.url() });
const identityResult = z.object({ status: z.enum(['verified', 'pending', 'failed']) });
const phoneChangeStatus = z.object({ available: z.boolean() });

export function PilotIdentity({ uid, enabled, returned, phoneChange = false }:
  { uid: string; enabled: boolean; returned?: string; phoneChange?: boolean }) {
  const handled = useRef(false);
  const [message, setMessage] = useState('');
  const availability = useQuery({
    queryKey: [uid, 'pilot_phone_change'],
    queryFn: () => verification('identity-change-status', phoneChangeStatus),
    enabled: phoneChange,
  });
  const available = phoneChange ? availability.data?.available : enabled;
  const check = useMutation({
    mutationFn: (attempt?: string) => verification('identity-verify', identityResult, attempt ? { attempt } : {}),
    onSuccess: async ({ status }) => {
      setMessage(status === 'pending' ? '인증 결과를 기다리고 있어요. 잠시 후 다시 확인해 주세요.'
        : status === 'failed' ? '인증이 취소됐거나 실패했어요. 다시 시작해 주세요.'
          : phoneChange ? '지인 차단에 사용하는 번호를 갱신했어요.' : '');
      if (status === 'verified') {
        await refreshPilot(uid);
        if (phoneChange) await availability.refetch();
      }
    },
  });
  const checkResult = check.mutate;
  useEffect(() => {
    if ((!phoneChange && !enabled) || typeof returned !== 'string' || !returned.startsWith('pass-') || handled.current) return;
    handled.current = true;
    if (Platform.OS === 'web') window.history.replaceState(window.history.state, '', phoneChange ? '/settings?section=phone' : '/onboarding');
    checkResult(returned.slice(5));
  }, [enabled, returned, checkResult, phoneChange]);
  const start = useMutation({
    mutationFn: async () => {
      const [sdk, params] = await Promise.all([loadPortOne(),
        verification(phoneChange ? 'identity-change-start' : 'identity-start', identityRequest)]);
      const result = await sdk.requestIdentityVerification(params);
      checkResult(result?.identityVerificationId?.startsWith('pass-') ? result.identityVerificationId.slice(5) : undefined);
    },
  });
  return <Card>
    <T type="h3">PASS 휴대폰 본인인증</T>
    <T>{phoneChange ? '고객지원에서 기존 계정을 확인한 후 30분 이내에 새 번호로 인증해 주세요. 차단한 번호 목록은 유지돼요.'
      : 'PASS에서 확인한 생년월일로 성인 여부를 확인해요. 휴대폰 번호는 중복 가입과 지인 차단에 사용해요.'}</T>
    {available ? <>
      <Button label="PASS로 본인인증" icon="shield" busy={start.isPending || check.isPending} onPress={() => start.mutate()} />
      <Button label="인증 결과 확인" variant="ghost" disabled={start.isPending || check.isPending} onPress={() => checkResult(undefined)} />
    </> : !phoneChange ? <T>본인인증 공급자 연결을 준비하고 있어요.</T> : null}
    {message ? <T>{message}</T> : null}
    <ErrorText error={start.error ?? check.error ?? availability.error} />
  </Card>;
}

function photoEdit(asset: ImagePickerAsset, turns: number) {
  const { width, height } = asset;
  const size = Math.min(width, height);
  if (!size || Math.max(width, height) > 8192 || (asset.fileSize ?? 0) > 15_000_000) {
    throw new Error('15MB 이하의 사진을 선택해 주세요.');
  }
  const edit = ImageManipulator.manipulate(asset.uri);
  edit.crop({ originX: Math.floor((width - size) / 2), originY: Math.floor((height - size) / 2), width: size, height: size });
  if (turns) edit.rotate(turns * 90);
  if (size > 960) edit.resize({ width: 960 });
  return edit;
}

const photoStatus = z.object({ available: z.boolean(), state: z.enum(['PENDING', 'VERIFIED', 'RETAKE']).nullable() });
const photoLabels = { PENDING: '운영자 확인 대기', VERIFIED: '얼굴 확인 완료', RETAKE: '사진 재제출 필요' };

export function PilotFaceForm({ uid }: { uid: string }) {
  const [accepted, setAccepted] = useState(false);
  const [asset, setAsset] = useState<ImagePickerAsset>();
  const [turns, setTurns] = useState(0);
  const [feedback, setFeedback] = useState<unknown>();
  const status = useQuery({ queryKey: [uid, 'pilot_photo'], queryFn: () => verification('photo-status', photoStatus) });
  async function pick(camera: boolean) {
    setFeedback(undefined);
    try {
      if (camera && Platform.OS !== 'web' && !(await requestCameraPermissionsAsync()).granted) {
        throw new Error('설정에서 카메라 권한을 허용하거나 앨범에서 사진을 선택해 주세요.');
      }
      const options = { mediaTypes: ['images'] as ['images'], exif: false, allowsMultipleSelection: false };
      const result = await (camera ? launchCameraAsync(options) : launchImageLibraryAsync(options));
      if (!result.canceled) { setAsset(result.assets[0]); setTurns(0); }
    } catch (reason) { setFeedback(reason); }
  }
  const upload = useMutation({
    mutationFn: async (image: ImagePickerAsset) => {
      const edit = photoEdit(image, turns);
      try {
        const rendered = await edit.renderAsync();
        try {
          const { base64 } = await rendered.saveAsync({ format: SaveFormat.JPEG, compress: 0.76, base64: true });
          if (!base64) throw new Error('선택한 사진을 열 수 없어요.');
          const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
          if (bytes.length > 950_000) throw new Error('더 작은 사진을 선택해 주세요.');
          await verification('photo-upload', confirmed, bytes);
        } finally { rendered.release(); }
      } finally { edit.release(); }
    },
    onSuccess: async () => { setAsset(undefined); setAccepted(false); await refreshPilot(uid); },
  });
  const state = status.data?.state;
  return <Card>
    <T type="h3">프로필 사진 제출</T>
    {state && <Badge tone={state === 'VERIFIED' ? 'strong' : 'attention'}>{photoLabels[state]}</Badge>}
    <T>얼굴 전체가 잘 보이도록 중앙에 배치해 주세요. 운영자가 대면 또는 영상 확인 후 승인해요. 승인 후 참여 조건을 충족한 그룹원에게 프로필 사진이 표시될 수 있어요.</T>
    {status.data?.available && <>
      <Row style={{ flexWrap: 'wrap' }}>
        <Button label="앨범에서 선택" variant="secondary" disabled={upload.isPending} onPress={() => void pick(false)} />
        <Button label="카메라 열기" variant="ghost" disabled={upload.isPending} onPress={() => void pick(true)} />
      </Row>
      {asset && <>
        <View style={{ width: 160, height: 160, overflow: 'hidden', borderRadius: 12 }}>
          <Image source={asset.uri} contentFit="cover" cachePolicy="none" alt="중앙을 자른 프로필 사진 미리보기"
            style={{ width: 160, height: 160, transform: [{ rotate: String(turns * 90) + 'deg' }] }} />
        </View>
        <Button label="사진 90도 회전" variant="ghost" disabled={upload.isPending} onPress={() => setTurns((value) => (value + 1) % 4)} />
        <Choice active={accepted} label="운영자 검토 및 프로필 이용에 동의" onPress={() => setAccepted(!accepted)} />
        {state && <T>교체하면 새 사진을 확인할 때까지 얼굴 승인이 보류돼요.</T>}
        <Button label="사진 제출" disabled={!accepted} busy={upload.isPending} onPress={() => upload.mutate(asset)} />
      </>}
    </>}
    <Button label="사진 상태 새로고침" variant="ghost" onPress={() => void refreshPilot(uid)} />
    <ErrorText error={feedback ?? upload.error ?? status.error} />
  </Card>;
}
