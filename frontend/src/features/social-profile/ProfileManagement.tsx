import { router } from 'expo-router';
import { useState } from 'react';
import { Avatar } from '@/components/photos';
import { Busy, Button, Card, ErrorText, Heading, NavRow, Row, Screen, T } from '@/components/ui';
import { useCommand, useData } from '@/lib/api';
import { mockMode } from '@/lib/config';
import type { Self } from '@/lib/types';
import { LocationForm } from './ActivityRegion';
import { PilotFaceForm } from './PilotSignup';
import { DemoFaceForm, ProfileForm } from './ProfileForms';

type ManagementSection = 'edit' | 'region' | 'photo';

export function ProfileManagement({ section }: { section: ManagementSection }) {
  const self = useData('self');
  if (self.isPending) return <Screen back><Busy /></Screen>;
  if (self.error || !self.data) return <Screen back><ErrorText error={self.error} retry={() => void self.refetch()} /></Screen>;
  return <ManagedProfile key={self.data.id + section} self={self.data} section={section} />;
}

function ManagedProfile({ self, section }: { self: Self; section: ManagementSection }) {
  const save = useCommand();
  const [confirmed, setConfirmed] = useState(false);
  const goBack = () => router.canGoBack() ? router.back() : router.replace('/profile-edit');
  return <Screen back>
    {section === 'edit' ? <>
      <Heading title="프로필 수정" />
      <Card>
        <Row><Avatar path={self.photo} size={58} name={self.nickname ?? '내'} />
          <T>{self.nickname}</T></Row>
        <NavRow href="/photo-change" title="사진 변경" icon="camera" push />
        <NavRow href="/activity-region" title="활동지역 설정" subtitle={self.region ?? undefined} icon="map-pin" push />
      </Card>
      <ProfileForm self={self} />
    </> : section === 'region' ? <>
      <Heading title="활동지역 설정" />
      <LocationForm initialRegion={self.region ?? ''} saving={save.isPending} saved={save.isSuccess} error={save.error}
        onChoose={(position) => save.mutate({ action: 'set_location', body: position })} />
    </> : <>
      <Heading title="프로필 사진 변경" />
      {confirmed ? mockMode && self.photo?.startsWith('fixture:') ? <DemoFaceForm current={self.photo} /> : <PilotFaceForm uid={self.id} />
        : <Card>
          <T accessibilityRole="alert">프로필 사진 변경 시 얼굴 재인증이 필요합니다.</T>
          <Row style={{ flexWrap: 'wrap' }}>
            <Button label="취소" variant="ghost" onPress={goBack} />
            <Button label="사진 변경" icon="camera" onPress={() => setConfirmed(true)} />
          </Row>
        </Card>}
    </>}
  </Screen>;
}
