import { Pressable, StyleSheet, View } from 'react-native';
import { feedback } from '@/design/theme';
import type { SocialMode } from '@/lib/types';
import { Icon, T, useColors } from '@/components/ui';

const modes = [
  { id: 'E', title: '먼저 다가가고 싶어요.', subtitle: '친구를 초대해서 그룹을 만들어요.' },
  { id: 'I', title: '누군가 먼저 다가와 줬으면 좋겠어요.', subtitle: '그룹을 찾아 참여를 신청하거나 초대를 받아요.' },
] as const;

export function ModeOptions({ value, onChange }: { value: SocialMode | null; onChange: (mode: SocialMode) => void }) {
  const colors = useColors();
  return <View accessibilityRole="radiogroup" accessibilityLabel="친구 모드" style={{ gap: 8 }}>
    {modes.map((mode) => {
      const selected = mode.id === value;
      return <Pressable key={mode.id} accessibilityRole="radio" accessibilityState={{ checked: selected }} aria-checked={selected}
        accessibilityLabel={mode.title} onPress={() => { if (!selected) { feedback(); onChange(mode.id); } }}
        style={({ pressed }) => [styles.mode, {
          borderColor: selected ? colors.actionPrimary : colors.border, backgroundColor: colors.surface, opacity: pressed ? 0.73 : 1,
        }]}>
        <View style={[styles.monogram, { backgroundColor: selected ? colors.actionPrimary : colors.surfaceSubtle }]}>
          <T type="h2" color={selected ? colors.actionForeground : colors.textPrimary}>{mode.id}</T>
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <T type="small" style={{ fontWeight: '800' }}>{mode.title}</T>
          <T type="caption" color={colors.textSecondary}>{mode.subtitle}</T>
        </View>
        <Icon name={selected ? 'check-circle' : 'circle'} size={19} color={selected ? colors.textPrimary : colors.textMuted} />
      </Pressable>;
    })}
  </View>;
}

export function InviteToggle({ value, disabled, onChange }: { value: boolean; disabled?: boolean; onChange: (value: boolean) => void }) {
  const colors = useColors();
  return <Pressable accessibilityRole="switch" accessibilityLabel="새 그룹 초대 받기" accessibilityState={{ checked: value, disabled }}
    aria-checked={value} disabled={disabled} onPress={() => { feedback(); onChange(!value); }}
    style={({ pressed }) => [styles.switchRow, pressed && { opacity: 0.72 }]}>
    <View style={{ flex: 1, gap: 2 }}>
      <T type="small" style={{ fontWeight: '800' }}>새 그룹 초대 받기</T>
      <T type="caption" color={colors.textSecondary}>{value ? '초대 수신 중' : '초대 일시 중지'}</T>
    </View>
    <View style={[styles.track, { backgroundColor: value ? colors.actionPrimary : colors.surfaceSubtle,
      borderColor: value ? colors.actionPrimary : colors.borderStrong, alignItems: value ? 'flex-end' : 'flex-start' }]}>
      <View style={[styles.thumb, { backgroundColor: value ? colors.actionForeground : colors.textSecondary }]} />
    </View>
  </Pressable>;
}

const styles = StyleSheet.create({
  mode: { flexDirection: 'row', alignItems: 'center', gap: 11, padding: 11, minHeight: 70, borderWidth: 1, borderRadius: 15 },
  monogram: { width: 43, height: 43, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  switchRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 48, gap: 10 },
  track: { width: 44, height: 26, borderRadius: 13, borderWidth: 1, justifyContent: 'center', paddingHorizontal: 3 },
  thumb: { width: 18, height: 18, borderRadius: 9 },
});
