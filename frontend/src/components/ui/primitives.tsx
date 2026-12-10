import { Feather } from '@expo/vector-icons';
import type { ComponentProps, ReactNode } from 'react';
import { Platform, StyleSheet, Text, View, type TextProps, type ViewProps } from 'react-native';
import { useColors } from '@/design/theme';

export type IconName = ComponentProps<typeof Feather>['name'];

export function Icon({ name, size = 20, color }: { name: IconName; size?: number; color?: import('react-native').ColorValue }) {
  const colors = useColors();
  return <Feather name={name} size={size} accessible={false} aria-hidden
    color={typeof color === 'number' ? colors.textPrimary : color ?? colors.textPrimary} />;
}

type TypographyProps = TextProps & { type?: 'hero' | 'title' | 'h2' | 'h3' | 'body' | 'small' | 'caption'; color?: string };
export function T({ type = 'body', color, style, ...props }: TypographyProps) {
  const colors = useColors();
  return <Text {...props} style={[styles.text, styles[type], { color: color ?? colors.textPrimary }, style]} />;
}

export function Row({ style, ...props }: ViewProps) {
  return <View style={[styles.row, style]} {...props} />;
}

export function Card({ style, ...props }: ViewProps) {
  const colors = useColors();
  return <View style={[styles.card, { borderColor: colors.border, backgroundColor: colors.surface }, style]} {...props} />;
}

export function Badge({ children, tone = 'neutral', icon }: {
  children: ReactNode; tone?: 'strong' | 'neutral' | 'attention' | 'success' | 'warning' | 'danger'; icon?: IconName;
}) {
  const colors = useColors();
  const warning = { foreground: colors.warningForeground, background: colors.warningSurface, icon: 'clock' } as const;
  const variants = {
    neutral: { foreground: colors.textSecondary, background: colors.surfaceSubtle, icon: undefined },
    strong: { foreground: colors.actionForeground, background: colors.actionPrimary, icon: undefined },
    attention: warning,
    warning,
    success: { foreground: colors.successForeground, background: colors.successSurface, icon: 'check-circle' },
    danger: { foreground: colors.dangerForeground, background: colors.dangerSurface, icon: 'alert-circle' },
  } as const;
  const { foreground, background } = variants[tone];
  const indicator = icon ?? variants[tone].icon;
  return <Row style={[styles.badge, { backgroundColor: background, borderColor: 'transparent' }]}>
    {indicator && <Icon name={indicator} size={13} color={foreground} />}<T type="caption" color={foreground}>{children}</T>
  </Row>;
}

const styles = StyleSheet.create({
  text: { fontFamily: Platform.select({ web: 'Apple SD Gothic Neo, Noto Sans KR, system-ui, sans-serif', ios: 'System', android: 'sans-serif' }) },
  hero: { fontSize: 37, lineHeight: 45, fontWeight: '900', letterSpacing: -1.55 },
  title: { fontSize: 30, lineHeight: 39, fontWeight: '800', letterSpacing: -1.1 },
  h2: { fontSize: 24, lineHeight: 32, fontWeight: '800', letterSpacing: -0.75 },
  h3: { fontSize: 18, lineHeight: 25, fontWeight: '800', letterSpacing: -0.32 },
  body: { fontSize: 15, lineHeight: 23 },
  small: { fontSize: 14, lineHeight: 20, fontWeight: '500' },
  caption: { fontSize: 12, lineHeight: 18, fontWeight: '600' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  card: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 19, padding: 16, gap: 12 },
  badge: { borderRadius: 8, borderWidth: 1, paddingHorizontal: 8, paddingVertical: 2, alignSelf: 'flex-start', gap: 4 },
});
