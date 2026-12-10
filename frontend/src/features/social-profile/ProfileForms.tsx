import { useState } from 'react';
import { View } from 'react-native';
import { Avatar } from '@/components/photos';
import { Button, Card, Choice, useColors, ErrorText, Field, Row, T } from '@/components/ui';
import { useCommand } from '@/lib/api';
import { interests, mockMode, mockRegions } from '@/lib/config';
import { profileSchema } from '@/lib/format';
import { currentLocation } from '@/lib/location';
import type { Self } from '@/lib/types';

const genders = ['미공개', '여성', '남성', '기타'] as const;
type Position = { region: string; lat: number; lon: number };

export function LocationForm({ onChoose, initialRegion = '' }: { onChoose: (position: Position) => void; initialRegion?: string }) {
  const colors = useColors();
  const [region, setRegion] = useState(initialRegion);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  async function locate() {
    setBusy(true);
    setError(undefined);
    try { const { lat, lon } = await currentLocation(); onChoose({ region, lat, lon }); }
    catch (reason) { setError(reason); }
    finally { setBusy(false); }
  }
  return <Card>
    <T type="h3">거주 지역</T>
    <T color={colors.textSecondary}>다른 사용자에게는 행정구역과 예상 이동 시간만 표시돼요.</T>
    {mockMode && <Row style={{ flexWrap: 'wrap' }}>
      {mockRegions.map((item) => <Choice label={item.region + ' 테스트 위치'} key={item.region} active={region === item.region}
        onPress={() => { setRegion(item.region); onChoose(item); }} />)}
    </Row>}
    <Field label="행정구역" placeholder="예: 마포구" maxLength={30} value={region} onChangeText={setRegion} />
    <Choice icon="check" label="거주지 설정에 위치 사용 동의" active={consent} onPress={() => setConsent(!consent)} />
    <ErrorText error={error} />
    <Button variant="secondary" label="현재 위치로 설정" icon="map-pin" disabled={!consent || !region.trim()} busy={busy} onPress={() => void locate()} />
  </Card>;
}

export function ProfileForm({ self, position, onSaved, compactSignup = false }: {
  self: Self; position?: Position; onSaved?: () => void; compactSignup?: boolean;
}) {
  const colors = useColors();
  const [nickname, setNickname] = useState(self.nickname ?? '');
  const [gender, setGender] = useState(self.gender ?? '미공개');
  const [bio, setBio] = useState(self.bio ?? '');
  const [tags, setTags] = useState(self.interests);
  const [error, setError] = useState<string>();
  const [showOptional, setShowOptional] = useState(false);
  const save = useCommand();
  return <Card>
    <Row>
      <Avatar path={self.photo} size={58} name={nickname || '내'} />
      <View style={{ flex: 1 }}><T type="h3">프로필</T><T type="caption" color={colors.textSecondary}>인증된 나이 · {self.age ?? '미확인'}세</T></View>
    </Row>
    <Field label="닉네임" maxLength={24} value={nickname} onChangeText={setNickname} />
    {compactSignup && <Choice label="선택 프로필 항목" active={showOptional} onPress={() => setShowOptional(!showOptional)} />}
    {(!compactSignup || showOptional) && <>
      <Field label="자기소개" placeholder="예. 공강에 카공하거나 저녁에 가볍게 산책해요." maxLength={300} value={bio} onChangeText={setBio} multiline />
      <T type="small">성별</T>
      <Row style={{ flexWrap: 'wrap' }}>{genders.map((item) => <Choice key={item} label={item} active={gender === item} onPress={() => setGender(item)} />)}</Row>
    </>}
    <T type="small">{compactSignup ? '관심사 한 가지 이상 선택' : '관심사'}</T>
    <Row style={{ flexWrap: 'wrap' }}>{interests.map((item) => <Choice key={item.id} label={item.label} active={tags.includes(item.id)}
      onPress={() => setTags((previous) => previous.includes(item.id) ? previous.filter((tag) => tag !== item.id) : [...previous, item.id])} />)}</Row>
    <ErrorText error={error ?? save.error} />
    {save.isSuccess && !onSaved && <T color={colors.textPrimary}>프로필을 저장했어요.</T>}
    <Button label={self.active ? '프로필 저장' : '가입 완료'} icon="check" busy={save.isPending} onPress={() => {
      const data = profileSchema.safeParse({ nickname, gender, bio, interests: tags });
      if (!data.success) { setError('닉네임과 관심사를 확인해 주세요.'); return; }
      setError(undefined);
      save.mutate({ action: 'save_profile', body: { ...data.data, ...position } }, { onSuccess: onSaved });
    }} />
  </Card>;
}

export function DemoFaceForm({ current }: { current?: string | null }) {
  const colors = useColors();
  const [photo, setPhoto] = useState(current ?? 'fixture:1');
  const request = useCommand();
  return <Card>
    <T type="h3">테스트 얼굴 대조</T>
    <T color={colors.textSecondary}>가상 사진 한 장을 선택해 신분증·실시간 얼굴 확인과 프로필 대조가 완료되는 흐름을 테스트해요.</T>
    <Row style={{ flexWrap: 'wrap' }}>{[1, 2, 3].map((index) => {
      const path = 'fixture:' + index;
      return <View key={path} style={{ alignItems: 'center', gap: 6 }}><Avatar size={70} path={path} name={`테스트 사진 ${index}`} />
        <Choice label={`사진 ${index}`} active={photo === path} onPress={() => setPhoto(path)} /></View>;
    })}</Row>
    <ErrorText error={request.error} />
    {request.isSuccess && Boolean(current) && <T color={colors.textPrimary}>사진 대조를 완료했어요.</T>}
    <Button label="테스트 얼굴 인증 완료" icon="user-check" busy={request.isPending}
      onPress={() => request.mutate({ action: 'mock_face', body: { photo } })} />
  </Card>;
}
