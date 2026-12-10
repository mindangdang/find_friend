import { useNavigation, usePreventRemove } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert, Platform, View } from 'react-native';
import { Avatar } from '@/components/photos';
import { Button, Card, Choice, useColors, ErrorText, Field, Row, T } from '@/components/ui';
import { useCommand } from '@/lib/api';
import { interests } from '@/lib/config';
import { profileSchema } from '@/lib/format';
import type { Self } from '@/lib/types';

const genders = ['미공개', '여성', '남성', '기타'] as const;
export function ProfileForm({ self, compactSignup = false }: { self: Self; compactSignup?: boolean }) {
  const colors = useColors();
  const [nickname, setNickname] = useState(self.nickname ?? '');
  const [gender, setGender] = useState(self.gender ?? '미공개');
  const [bio, setBio] = useState(self.bio ?? '');
  const [tags, setTags] = useState(self.interests);
  const [error, setError] = useState<string>();
  const [showOptional, setShowOptional] = useState(false);
  const save = useCommand();
  const draft = { nickname, gender, bio, interests: [...tags].sort() };
  const [saved, setSaved] = useState(() => JSON.stringify(draft));
  const dirty = JSON.stringify(draft) !== saved;
  return <Card>
    {self.active && <ProfileDraftProtection dirty={dirty} />}
    <T type="small" color={colors.textSecondary}>인증된 나이 · {self.age != null ? self.age + '세' : '미확인'}</T>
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
    {save.isSuccess && !dirty && <T accessibilityLiveRegion="polite">프로필을 저장했어요.</T>}
    <Button label={self.active ? '변경사항 저장' : '가입 완료'} icon="check" disabled={self.active && !dirty} busy={save.isPending} onPress={() => {
      const data = profileSchema.safeParse({ nickname, gender, bio, interests: tags });
      if (!data.success) { setError('닉네임과 관심사를 확인해 주세요.'); return; }
      setError(undefined);
      save.mutate({ action: 'save_profile', body: data.data }, { onSuccess: () => setSaved(JSON.stringify(draft)) });
    }} />
  </Card>;
}

function ProfileDraftProtection({ dirty }: { dirty: boolean }) {
  const navigation = useNavigation();
  const warning = '저장하지 않은 변경사항을 삭제하고 나갈까요?';
  usePreventRemove(dirty, ({ data }) => {
    if (Platform.OS === 'web') {
      if (window.confirm(warning)) navigation.dispatch(data.action);
      return;
    }
    Alert.alert('변경사항이 저장되지 않았어요', warning, [
      { text: '계속 편집', style: 'cancel' },
      { text: '나가기', style: 'destructive', onPress: () => navigation.dispatch(data.action) },
    ]);
  });
  useEffect(() => {
    if (!dirty || Platform.OS !== 'web') return;
    function beforeUnload(event: BeforeUnloadEvent) { event.preventDefault(); }
    window.addEventListener('beforeunload', beforeUnload);
    return () => window.removeEventListener('beforeunload', beforeUnload);
  }, [dirty]);
  return null;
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
