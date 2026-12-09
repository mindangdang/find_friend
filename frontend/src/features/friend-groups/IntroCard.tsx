import { View } from 'react-native';
import { Avatar } from '@/components/photos';
import { Badge, Row, T, useColors } from '@/components/ui';
import { occupations, type GroupIntro } from './api';

export function IntroCard({ person }: { person: Omit<GroupIntro, 'id' | 'seen'> }) {
  const colors = useColors();
  return <>
    <View style={{ width: '100%', maxWidth: 420, alignSelf: 'center' }}>
      <Avatar path={person.photo} name="그룹원" size={280} fillWidth />
      {!person.photo && <T type="small" color={colors.textSecondary}>사진 비공개</T>}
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
