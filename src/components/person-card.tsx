import { router } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';
import { Avatar } from './photos';
import { Badge, Button, Card, colors, Icon, Row, T } from './ui';
import type { Person } from '@/lib/types';

export function PersonCard({ person, selected, onToggle }: { person: Person; selected: boolean; onToggle: () => void }) {
  return <Card style={styles.card}>
    <Pressable accessibilityRole="button" accessibilityLabel={person.nickname + ' 프로필 보기'}
      onPress={() => router.push({ pathname: '/profile/[id]', params: { id: person.id } })} style={({ pressed }) => [{ opacity: pressed ? 0.65 : 1 }]}>
      <Row style={{ gap: 11 }}>
        <Avatar path={person.photo} name={person.nickname} size={67} />
        <View style={{ flex: 1, gap: 3 }}>
          <Row style={{ gap: 5, flexWrap: 'wrap' }}>
            <T type="h3">{person.nickname}</T><T type="small" color={colors.muted}>{person.age}세</T>
            {person.verified && <Icon name="check-circle" size={15} />}
          </Row>
          <Row style={{ gap: 4 }}><Icon name="map-pin" size={13} color={colors.light} /><T type="caption" color={colors.muted}>{person.region}</T></Row>
          <Row style={{ gap: 4 }}><Icon name="clock" size={13} /><T type="caption" color={colors.green}>대중교통 {person.minutes}분</T></Row>
        </View>
        <Icon name="chevron-right" size={17} color={colors.light} />
      </Row>
    </Pressable>
    <T type="small" color={colors.muted} numberOfLines={2} style={{ minHeight: 40 }}>{person.bio}</T>
    <Row style={{ gap: 5, flexWrap: 'wrap' }}>
      {(person.commonInterests.length ? person.commonInterests : person.interests).slice(0, 3)
        .map((tag) => <Badge key={tag} tone={person.commonInterests.includes(tag) ? 'green' : 'neutral'}>{tag}</Badge>)}
    </Row>
    <Button label={selected ? '초대 선택됨' : '그룹에 초대'} icon={selected ? 'check' : 'user-plus'}
      variant={selected ? 'primary' : 'secondary'} compact onPress={onToggle} />
  </Card>;
}

const styles = StyleSheet.create({ card: { gap: 12, flex: 1, minWidth: 0 } });
