import { router } from 'expo-router';
import { memo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Avatar } from '@/components/photos';
import { Badge, Button, Icon, Row, T, useColors } from '@/components/ui';
import { activityLabels } from '@/features/meeting-intents/api';
import { reasonLabels } from '@/features/meeting-intents/contract';
import type { Person } from '@/lib/types';

export const PersonCard = memo(function PersonCard({ person, selected, blocked, onToggle, onInspect, onLightning }: {
  person: Person; selected: boolean; blocked: boolean; onToggle: (person: Person) => void;
  onInspect?: (person: Person) => void; onLightning?: (person: Person) => void;
}) {
  const colors = useColors();
  const match = person.intents?.[0];
  const tags = person.commonInterests.length ? person.commonInterests : person.interests;
  return <Row style={[styles.entry, { borderBottomColor: colors.border }]}>
    <Pressable accessibilityRole="button" accessibilityLabel={person.nickname + ' 프로필 보기'}
      onPress={() => onInspect ? onInspect(person) : router.push({ pathname: '/profile/[id]', params: { id: person.id } })}
      style={({ pressed }) => ({ flex: 1, opacity: pressed ? 0.68 : 1 })}>
      <Row style={{ gap: 11, alignItems: 'flex-start' }}>
        <Avatar path={person.photo} name={person.nickname} size={58} />
        <View style={{ flex: 1, gap: 3 }}>
          <Row style={{ gap: 5, flexWrap: 'wrap' }}>
            <T type="h3">{person.nickname}</T><T type="small" color={colors.textSecondary}>{person.age}세</T>
            {person.verified && <Icon name="check-circle" size={14} />}
          </Row>
          <T type="caption" color={colors.textSecondary}>{person.region}{person.minutes === null ? '' : ` · 대중교통 ${person.minutes}분 이내`}</T>
          {person.story && <T type="small" numberOfLines={2}>{person.story.text}</T>}
          <Row style={{ flexWrap: 'wrap', gap: 4, marginTop: 2 }}>
            {match ? <Badge icon="clock">{match.title}</Badge> : person.intent && <Badge icon="clock">{person.intent.title ?? activityLabels[person.intent.activity]}</Badge>}
            {tags.slice(0, 2).map((tag) => <Badge key={tag} icon={person.commonInterests.includes(tag) ? 'check' : undefined}>{tag}</Badge>)}
          </Row>
          {match?.reason && <T type="small" color={colors.textSecondary}>{reasonLabels[match.reason]}</T>}
        </View>
      </Row>
    </Pressable>
    {onLightning ? <Button label="번개약속" variant="ghost" compact onPress={() => onLightning(person)} /> : <Pressable accessibilityRole="checkbox" accessibilityLabel={person.nickname + ' 초대 선택'}
      accessibilityState={{ checked: selected, disabled: blocked }} aria-checked={selected} disabled={blocked} onPress={() => onToggle(person)}
      style={({ pressed }) => [styles.toggle, { opacity: pressed ? 0.64 : 1, borderColor: selected ? colors.actionPrimary : colors.borderStrong,
        backgroundColor: selected ? colors.actionPrimary : colors.surface }]}>
      <Icon name={selected ? 'check' : 'plus'} size={19} color={selected ? colors.actionForeground : blocked ? colors.textMuted : colors.textPrimary} />
    </Pressable>}
  </Row>;
});

const styles = StyleSheet.create({
  entry: { paddingVertical: 13, paddingHorizontal: 5, minHeight: 84, borderBottomWidth: StyleSheet.hairlineWidth, gap: 10 },
  toggle: { width: 48, height: 48, borderRadius: 15, borderWidth: StyleSheet.hairlineWidth, alignItems: 'center', justifyContent: 'center' },
});
