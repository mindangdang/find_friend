import { Feather } from '@expo/vector-icons';
import { BlurTargetView } from 'expo-blur';
import { Link, router } from 'expo-router';
import type { Href } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import type { ComponentProps, ElementRef, ReactNode } from 'react';
import { AccessibilityInfo, ActivityIndicator, Animated, Easing, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import type { TextInputProps, TextProps, ViewProps } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useColors } from '@/design/theme';
import { layout } from '@/design/tokens';
import { appName } from '@/lib/config';
import { GlassSurface } from './glass';

export { useColors } from '@/design/theme';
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

export function Brand() {
  const colors = useColors();
  return <Row style={styles.brand}>
    <View style={[styles.brandIcon, { backgroundColor: colors.actionPrimary }]}><Icon name="users" color={colors.actionForeground} size={19} /></View>
    <T type="h3" style={{ fontWeight: '900', letterSpacing: -0.75 }}>{appName}</T>
  </Row>;
}

export function Header({ location, back = false }: { location?: string | null; back?: boolean }) {
  const inset = useSafeAreaInsets();
  const colors = useColors();
  return <View style={[styles.header, { paddingTop: inset.top, backgroundColor: colors.background }]}>
    <Row style={styles.headerInner}>
      {back ? <IconButton name="arrow-left" label="뒤로 가기" onPress={() => router.canGoBack() ? router.back() : router.replace('/')} /> :
        <Link href="/" asChild>
          <Pressable accessibilityLabel={`${appName} 홈`} style={{ flexShrink: 0 }}><Brand /></Pressable>
        </Link>}
      <Row style={{ gap: 1, flexShrink: 1 }}>
        {Boolean(location) && <Pressable accessibilityRole="button" accessibilityLabel={`거주지 설정, ${location}`} onPress={() => router.push('/settings?section=location')} style={styles.headerLocation}>
          <Icon name="map-pin" size={15} /><T type="small" numberOfLines={1} style={{ flexShrink: 1 }}>{location}</T>
        </Pressable>}
        <IconButton name="bell" label="알림" onPress={() => router.push('/notifications')} />
      </Row>
    </Row>
  </View>;
}

type ScreenProps = { children: ReactNode; location?: string | null; back?: boolean; header?: boolean;
  scroll?: boolean; tabbed?: boolean; dock?: ReactNode; dockAboveTabs?: boolean; pageWidth?: number };
export function Screen({ children, location, back = false, header = true, scroll = true, tabbed = !back && header,
  dock, dockAboveTabs = false, pageWidth }: ScreenProps) {
  const inset = useSafeAreaInsets();
  const colors = useColors();
  const blurTarget = useRef<ElementRef<typeof View>>(null);
  const dockOffset = Math.max(inset.bottom, 10) + (dockAboveTabs ? layout.tabsHeight + 12 : 0);
  const bottom = Math.max(inset.bottom, 14) + (tabbed ? layout.tabsHeight + 22 : 14) + (dock ? 88 : 0);
  const content = scroll ? <ScrollView keyboardShouldPersistTaps="handled"
    contentContainerStyle={[styles.scroll, { paddingTop: header ? 0 : Math.max(inset.top, 16), paddingBottom: bottom }]}>
    <View style={[styles.page, pageWidth ? { maxWidth: pageWidth } : null]}>{children}</View>
  </ScrollView> : children;
  return <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={[styles.screen, { backgroundColor: colors.background }]}>
    {header && <Header location={location} back={back} />}
    {dock ? <BlurTargetView ref={blurTarget} style={styles.screen}>{content}</BlurTargetView> : content}
    {dock && <Dock bottom={dockOffset} blurTarget={blurTarget}>{dock}</Dock>}
  </KeyboardAvoidingView>;
}

function Dock({ bottom, blurTarget, children }: { bottom: number; blurTarget: ComponentProps<typeof GlassSurface>['blurTarget']; children: ReactNode }) {
  const [opacity] = useState(() => new Animated.Value(1));
  useEffect(() => {
    let mounted = true;
    const begin = (reduced: boolean) => {
      if (!mounted || reduced) return;
      opacity.setValue(0);
      Animated.timing(opacity, { toValue: 1, duration: 160, easing: Easing.out(Easing.quad), useNativeDriver: Platform.OS !== 'web' }).start();
    };
    if (Platform.OS === 'web') begin(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false);
    else void AccessibilityInfo.isReduceMotionEnabled().then(begin).catch(() => {});
    return () => { mounted = false; opacity.stopAnimation(); };
  }, [opacity]);
  return <Animated.View pointerEvents="box-none" style={[styles.dock, { bottom, opacity }]}>
    <GlassSurface blurTarget={blurTarget} style={styles.dockInner}>{children}</GlassSurface>
  </Animated.View>;
}

export function useWide() {
  return useWindowDimensions().width >= 840;
}

export function Heading({ title, subtitle, action }: { title: string; subtitle?: string; action?: ReactNode }) {
  const colors = useColors();
  return <Row style={styles.heading}>
    <View style={{ flex: 1, gap: 6 }}><T type="title" accessibilityRole="header">{title}</T>{Boolean(subtitle) && <T color={colors.textSecondary}>{subtitle}</T>}</View>{action}
  </Row>;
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

export function ErrorText({ error, retry }: { error: unknown; retry?: () => void }) {
  const colors = useColors();
  if (!error) return null;
  return <Card style={{ backgroundColor: colors.dangerSurface, borderColor: colors.dangerForeground }}>
    <Row style={{ alignItems: 'flex-start' }}>
      <Icon name="alert-circle" size={17} color={colors.dangerForeground} />
      <T color={colors.dangerForeground} accessibilityRole="alert" accessibilityLiveRegion="polite" style={{ flex: 1 }}>{error instanceof Error ? error.message : String(error)}</T>
    </Row>
    {retry && <Button variant="secondary" label="다시 시도" icon="refresh-cw" compact onPress={retry} />}
  </Card>;
}

export function Busy() {
  const colors = useColors();
  return <View style={{ padding: 28 }}><ActivityIndicator color={colors.textPrimary} accessibilityLabel="불러오는 중" /></View>;
}

export function Skeleton({ count = 3 }: { count?: number }) {
  const colors = useColors();
  return <View accessibilityLabel="불러오는 중" accessibilityRole="progressbar" style={{ gap: 12 }}>
    {Array.from({ length: count }, (_, index) => <View key={index} style={{ backgroundColor: colors.surfaceSubtle, height: 74, borderRadius: 14 }} />)}
  </View>;
}

export function Empty({ title, icon = 'inbox', children }: { title: string; icon?: IconName; children?: ReactNode }) {
  return <Card style={styles.empty}>
    <Icon name={icon} size={24} /><T type="h3">{title}</T>{children}
  </Card>;
}

export function NavRow({ href, title, subtitle, icon, push }: { href: Href; title: string; subtitle?: string; icon: IconName; push?: boolean }) {
  const colors = useColors();
  return <Link href={href} push={push} asChild><Pressable>{({ pressed }) => <Row style={[styles.navRow, pressed && { opacity: 0.65 }]}>
    <View style={[styles.navIcon, { backgroundColor: colors.surfaceSubtle }]}><Icon name={icon} size={19} /></View>
    <View style={{ flex: 1, gap: 2 }}><T type="small" style={{ fontWeight: '700' }}>{title}</T>{Boolean(subtitle) && <T type="caption" color={colors.textSecondary}>{subtitle}</T>}</View>
    <Icon name="chevron-right" size={18} color={colors.textMuted} />
  </Row>}</Pressable></Link>;
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  scroll: { alignItems: 'center' },
  page: { maxWidth: layout.maxWidth, width: '100%', paddingHorizontal: layout.gutter, paddingTop: 12, gap: 20 },
  dock: { position: 'absolute', left: 14, right: 14, alignItems: 'center' },
  dockInner: { maxWidth: layout.dockWidth, width: '100%', padding: 7 },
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
  button: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7, paddingHorizontal: 15, paddingVertical: 8,
    minHeight: 52, borderRadius: 14, borderWidth: 1 },
  compact: { minHeight: 48, paddingHorizontal: 11 },
  iconButton: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center', borderRadius: 14 },
  header: { alignItems: 'center' },
  headerInner: { width: '100%', maxWidth: layout.maxWidth, minHeight: 69, justifyContent: 'space-between', paddingHorizontal: layout.gutter },
  brand: { gap: 8 },
  brandIcon: { width: 34, height: 34, borderRadius: 11, justifyContent: 'center', alignItems: 'center' },
  headerLocation: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 48, flexShrink: 1 },
  heading: { justifyContent: 'space-between', alignItems: 'center', gap: 12 },
  input: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 12, paddingHorizontal: 13, paddingVertical: 12, fontSize: 16, minHeight: 50 },
  choice: { paddingHorizontal: 13, minHeight: 48, borderRadius: 100, borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row', alignItems: 'center', gap: 6 },
  choiceCompact: { minHeight: 44, paddingHorizontal: 10 },
  empty: { alignItems: 'flex-start', paddingVertical: 24 },
  navRow: { flexDirection: 'row', alignItems: 'center', gap: 11, minHeight: 54, paddingVertical: 4 },
  navIcon: { width: 37, height: 37, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
});
