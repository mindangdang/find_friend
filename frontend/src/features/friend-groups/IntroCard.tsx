import { useState } from 'react';
import { View } from 'react-native';
import { Avatar } from '@/components/photos';
import { Badge, Button, Row, T, useColors } from '@/components/ui';
import { occupations, type GroupIntro } from './api';

export function IntroCard({ person, onPhotoReady }: { person: Omit<GroupIntro, 'id' | 'seen'>; onPhotoReady?: (ready: boolean) => void }) {
  const colors = useColors();
  const [photoState, setPhotoState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [revision, setRevision] = useState(0);
  return <>
    <View style={{ width: '100%', maxWidth: 420, alignSelf: 'center' }}>
      <Avatar key={revision} path={person.photo} name="그룹원" size={280} fillWidth revision={revision}
        onLoad={onPhotoReady ? () => { setPhotoState('ready'); onPhotoReady(true); } : undefined}
        onError={onPhotoReady ? () => { setPhotoState('error'); onPhotoReady(false); } : undefined} />
      {!person.photo && <T type="small" color={colors.textSecondary}>{onPhotoReady ? '프로필 사진을 사용할 수 없어요.' : '사진 비공개'}</T>}
      {Boolean(onPhotoReady && person.photo) && photoState === 'loading' && <T type="small">프로필 사진을 불러오는 중이에요.</T>}
      {onPhotoReady && photoState === 'error' && <>
        <T type="small">사진을 불러오지 못했어요.</T>
        <Button label="사진 다시 불러오기" variant="secondary" compact onPress={() => {
          setPhotoState('loading'); setRevision((current) => current + 1);
        }} />
      </>}
    </View>
    <Row style={{ flexWrap: 'wrap' }}>
      {person.age != null && <Badge>{person.age}세</Badge>}
      {person.gender ? <Badge>{person.gender}</Badge> : null}
      {person.region ? <Badge>{person.region}</Badge> : null}
      {person.occupation && <Badge>{occupations[person.occupation]}</Badge>}
      {person.age == null && !person.gender && !person.region && !person.occupation && <T type="small">공개된 소개 항목이 없어요.</T>}
    </Row>
  </>;
}
