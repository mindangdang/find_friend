import { ActivityIndicator, Pressable, StyleSheet, TextInput, View, type TextInputProps } from 'react-native';
import { useColors } from '@/design/theme';
import { Icon, T, type IconName } from './primitives';

export function Button({ label, onPress, icon, variant = 'primary', disabled = false, busy = false, compact = false }: {
  label: string; onPress: () => void; icon?: IconName; variant?: 'primary' | 'secondary' | 'ghost' | 'danger'; disabled?: boolean; busy?: boolean; compact?: boolean;
}) {
  const colors = useColors();
  const variants = {
    primary: { foreground: colors.actionForeground, background: colors.actionPrimary, border: 'transparent' },
    secondary: { foreground: colors.textPrimary, background: colors.surfaceSubtle, border: 'transparent' },
    ghost: { foreground: colors.textPrimary, background: 'transparent', border: colors.border },
    danger: { foreground: colors.dangerForeground, background: colors.dangerSurface, border: colors.dangerForeground },
  };
  const { foreground, background, border } = disabled
    ? { foreground: colors.textMuted, background: colors.surfaceSubtle, border: 'transparent' }
    : variants[variant];
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: disabled || busy, busy }}
    disabled={disabled || busy} onPress={onPress}
    style={({ pressed }) => [styles.button, compact && styles.compact, { backgroundColor: background, borderColor: border },
      pressed && { transform: [{ scale: 0.98 }] }]}>
    {busy ? <ActivityIndicator size="small" color={foreground} /> : (icon || variant === 'danger') && <Icon name={icon ?? 'alert-triangle'} size={17} color={foreground} />}
    <T type="small" color={foreground} style={{ fontWeight: '700', flexShrink: 1, textAlign: 'center' }}>{label}</T>
  </Pressable>;
}

export function IconButton({ name, label, onPress }: { name: IconName; label: string; onPress: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress}
    style={({ pressed }) => [styles.iconButton, pressed && { opacity: 0.64 }]}><Icon name={name} /></Pressable>;
}
export function Field({ label, style, ...props }: TextInputProps & { label: string }) {
  const colors = useColors();
  return <View style={{ gap: 7 }}>
    <T type="small" style={{ fontWeight: '700' }}>{label}</T>
    <TextInput accessibilityLabel={label} placeholderTextColor={colors.textMuted}
      selectionColor={colors.selection} cursorColor={colors.textPrimary} {...props}
      style={[styles.input, { backgroundColor: colors.surface, borderColor: colors.borderStrong, color: colors.textPrimary },
        props.multiline && { minHeight: 88, textAlignVertical: 'top' }, style]} />
  </View>;
}

export function Choice({ label, accessibilityLabel = label, active, onPress, icon, compact = false }: {
  label: string; accessibilityLabel?: string; active: boolean; onPress: () => void; icon?: IconName; compact?: boolean;
}) {
  const colors = useColors();
  return <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel} accessibilityState={{ selected: active }} aria-pressed={active} onPress={onPress}
    style={({ pressed }) => [styles.choice, compact && styles.choiceCompact, { backgroundColor: active ? colors.actionPrimary : colors.surface,
      borderColor: active ? colors.actionPrimary : colors.border }, pressed && { transform: [{ scale: 0.98 }] }]}>
    {icon && <Icon name={icon} size={15} color={active ? colors.actionForeground : colors.textPrimary} />}
    <T type="small" color={active ? colors.actionForeground : colors.textPrimary} style={{ fontWeight: '700', flexShrink: 1 }}>{label}</T>
  </Pressable>;
}

const styles = StyleSheet.create({
  button: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7, paddingHorizontal: 15, paddingVertical: 8,
    minHeight: 52, borderRadius: 14, borderWidth: 1 },
  compact: { minHeight: 48, paddingHorizontal: 11 },
  iconButton: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center', borderRadius: 14 },
  input: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 12, paddingHorizontal: 13, paddingVertical: 12, fontSize: 16, minHeight: 50 },
  choice: { paddingHorizontal: 13, minHeight: 48, borderRadius: 100, borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row', alignItems: 'center', gap: 6 },
  choiceCompact: { minHeight: 44, paddingHorizontal: 10 },
});
