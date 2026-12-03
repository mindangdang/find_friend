import { Feather } from '@expo/vector-icons';
import { Link, router } from 'expo-router';
import type { Href } from 'expo-router';
import type { ComponentProps, ReactNode } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import type { TextInputProps, TextProps, ViewProps } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { appName } from '@/lib/config';

export const colors = {
  bg: '#f7f8f3', surface: '#ffffff', foreground: '#182b23', muted: '#52635a', light: '#697a70',
  green: '#196249', deep: '#124f39', soft: '#e5f1e6', border: '#e1e9df', cream: '#faf0d9', amber: '#76571a', error: '#a33c31',
};
export type IconName = ComponentProps<typeof Feather>['name'];

export function Icon({ name, size = 20, color = colors.green }: { name: IconName; size?: number; color?: import("react-native").ColorValue }) {
  return <Feather name={name} size={size} color={typeof color === "number" ? colors.green : color ?? colors.green} />;
}

type TypographyProps = TextProps & { type?: 'hero' | 'title' | 'h2' | 'h3' | 'body' | 'small' | 'caption'; color?: string };
export function T({ type = 'body', color, style, ...props }: TypographyProps) {
  return <Text {...props} style={[styles.text, styles[type], color ? { color } : null, style]} />;
}

export function Row({ style, ...props }: ViewProps) {
  return <View style={[styles.row, style]} {...props} />;
}

export function Card({ style, ...props }: ViewProps) {
  return <View style={[styles.card, style]} {...props} />;
}

export function Badge({ children, tone = 'green', icon }: { children: ReactNode; tone?: 'green' | 'neutral' | 'warm'; icon?: IconName }) {
  const foreground = tone === 'warm' ? colors.amber : tone === 'neutral' ? colors.muted : colors.deep;
  return <Row style={[styles.badge, { backgroundColor: tone === 'warm' ? colors.cream : tone === 'neutral' ? colors.bg : colors.soft }]}>
    {icon && <Icon name={icon} size={13} color={foreground} />}<T type="caption" color={foreground}>{children}</T>
  </Row>;
}

export function Button({ label, onPress, icon, variant = 'primary', disabled = false, busy = false, compact = false }: {
  label: string; onPress: () => void; icon?: IconName; variant?: 'primary' | 'secondary' | 'ghost' | 'danger'; disabled?: boolean; busy?: boolean; compact?: boolean;
}) {
  const foreground = variant === 'primary' ? 'white' : variant === 'danger' ? colors.error : colors.deep;
  return <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={disabled || busy} onPress={onPress}
    style={({ pressed }) => [styles.button, styles[variant], compact && styles.compact, { opacity: pressed || disabled ? 0.58 : 1 }]}>
    {busy ? <ActivityIndicator size="small" color={foreground} /> : icon && <Icon name={icon} size={17} color={foreground} />}
    <T type="small" color={foreground} style={{ fontWeight: '700' }}>{label}</T>
  </Pressable>;
}

export function IconButton({ name, label, onPress }: { name: IconName; label: string; onPress: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress}
    style={({ pressed }) => [styles.iconButton, pressed && { opacity: 0.6 }]}><Icon name={name} /></Pressable>;
}

export function Header({ location, back = false }: { location?: string | null; back?: boolean }) {
  const inset = useSafeAreaInsets();
  return <View style={[styles.header, { paddingTop: Math.max(inset.top, 0) }]}>
    <Row style={styles.headerInner}>
      {back ? <IconButton name="arrow-left" label="뒤로 가기" onPress={() => router.canGoBack() ? router.back() : router.replace('/')} /> :
        <Link href="/" asChild>
          <Pressable accessibilityLabel="동네친구 홈" style={styles.brand}>
            <View style={styles.brandIcon}><Icon name="message-circle" color="white" size={21} /></View>
            <T type="h3" style={{ fontWeight: '900', letterSpacing: -0.8 }}>{appName}</T>
          </Pressable>
        </Link>}
      <Row style={{ gap: 10 }}>
        {location && <Pressable accessibilityRole="button" accessibilityLabel="거주지 설정" onPress={() => router.push('/settings?section=location')} style={styles.headerLocation}>
          <Icon name="map-pin" size={15} /><T type="small">{location}</T><Icon name="chevron-down" size={14} />
        </Pressable>}
        <IconButton name="bell" label="알림" onPress={() => router.push('/notifications')} />
      </Row>
    </Row>
  </View>;
}

export function Screen({ children, location, back = false, header = true }: { children: ReactNode; location?: string | null; back?: boolean; header?: boolean }) {
  const inset = useSafeAreaInsets();
  return <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.screen}>
    {header && <Header location={location} back={back} />}
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.scroll, { paddingBottom: 35 + (back ? inset.bottom : 0) }]}>
      <View style={styles.page}>{children}</View>
    </ScrollView>
  </KeyboardAvoidingView>;
}

export function useWide() {
  return useWindowDimensions().width >= 840;
}

export function Heading({ title, subtitle, action }: { title: string; subtitle?: string; action?: ReactNode }) {
  return <Row style={styles.heading}>
    <View style={{ flex: 1, gap: 5 }}><T type="title" accessibilityRole="header">{title}</T>{subtitle && <T color={colors.muted}>{subtitle}</T>}</View>{action}
  </Row>;
}

export function Field({ label, style, ...props }: TextInputProps & { label: string }) {
  return <View style={{ gap: 6 }}>
    <T type="small" style={{ fontWeight: '700' }}>{label}</T>
    <TextInput accessibilityLabel={label} placeholderTextColor={colors.light} {...props}
      style={[styles.input, props.multiline && { minHeight: 85, textAlignVertical: 'top' }, style]} />
  </View>;
}

export function Choice({ label, active, onPress, icon }: { label: string; active: boolean; onPress: () => void; icon?: IconName }) {
  return <Pressable accessibilityRole="button" accessibilityState={{ selected: active }} onPress={onPress}
    style={[styles.choice, active && { backgroundColor: colors.deep, borderColor: colors.deep }]}>
    {icon && <Icon name={icon} size={15} color={active ? 'white' : colors.green} />}
    <T type="small" color={active ? 'white' : colors.muted} style={{ fontWeight: '700' }}>{label}</T>
  </Pressable>;
}

export function ErrorText({ error, retry }: { error: unknown; retry?: () => void }) {
  if (!error) return null;
  return <Card style={styles.errorBox}>
    <T color={colors.error} accessibilityRole="alert">{error instanceof Error ? error.message : String(error)}</T>
    {retry && <Button variant="secondary" label="다시 시도" icon="refresh-cw" compact onPress={retry} />}
  </Card>;
}

export function Busy() {
  return <View style={{ padding: 32 }}><ActivityIndicator color={colors.green} accessibilityLabel="불러오는 중" /></View>;
}

export function Empty({ title, icon = 'inbox', children }: { title: string; icon?: IconName; children?: ReactNode }) {
  return <Card style={styles.empty}>
    <Icon name={icon} size={27} /><T type="h3">{title}</T>{children}
  </Card>;
}

export function NavRow({ href, title, subtitle, icon }: { href: Href; title: string; subtitle?: string; icon: IconName }) {
  return <Link href={href} asChild><Pressable style={({ pressed }) => [styles.navRow, pressed && { opacity: 0.65 }]}>
    <View style={styles.navIcon}><Icon name={icon} size={19} /></View>
    <View style={{ flex: 1, gap: 2 }}><T type="small" style={{ fontWeight: '700' }}>{title}</T>{subtitle && <T type="caption" color={colors.muted}>{subtitle}</T>}</View>
    <Icon name="chevron-right" size={18} color={colors.light} />
  </Pressable></Link>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  scroll: { alignItems: 'center' },
  page: { maxWidth: 1112, width: '100%', paddingHorizontal: 22, paddingTop: 24, gap: 22 },
  text: { color: colors.foreground, fontFamily: Platform.select({ web: 'Pretendard, Apple SD Gothic Neo, Noto Sans KR, system-ui, sans-serif', ios: 'System', android: 'sans-serif' }) },
  hero: { fontSize: 43, lineHeight: 51, fontWeight: '900', letterSpacing: -1.9 },
  title: { fontSize: 28, lineHeight: 37, fontWeight: '900', letterSpacing: -0.9 },
  h2: { fontSize: 24, lineHeight: 32, fontWeight: '800', letterSpacing: -0.65 },
  h3: { fontSize: 19, lineHeight: 26, fontWeight: '800', letterSpacing: -0.4 },
  body: { fontSize: 15, lineHeight: 23 },
  small: { fontSize: 14, lineHeight: 20, fontWeight: '500' },
  caption: { fontSize: 12, lineHeight: 17, fontWeight: '700' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  card: { borderColor: colors.border, borderWidth: 1, borderRadius: 20, padding: 17, gap: 12, backgroundColor: colors.surface },
  badge: { borderRadius: 100, paddingHorizontal: 9, paddingVertical: 4, alignSelf: 'flex-start', gap: 4 },
  button: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7, paddingHorizontal: 16, minHeight: 46, borderRadius: 12 },
  primary: { backgroundColor: colors.green },
  secondary: { backgroundColor: colors.soft },
  ghost: { backgroundColor: 'transparent', borderColor: colors.border, borderWidth: 1 },
  danger: { backgroundColor: '#f8ece9' },
  compact: { minHeight: 39, paddingHorizontal: 12 },
  iconButton: { width: 42, height: 42, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.border, borderRadius: 13, backgroundColor: colors.surface },
  header: { backgroundColor: colors.surface, borderBottomWidth: 1, borderBottomColor: colors.border, alignItems: 'center' },
  headerInner: { width: '100%', maxWidth: 1112, minHeight: 68, justifyContent: 'space-between', paddingHorizontal: 22 },
  brand: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  brandIcon: { width: 37, height: 37, backgroundColor: colors.green, borderRadius: 12, justifyContent: 'center', alignItems: 'center' },
  headerLocation: { flexDirection: 'row', alignItems: 'center', gap: 5, minHeight: 40, alignSelf: 'center', paddingHorizontal: 7 },
  heading: { justifyContent: 'space-between', alignItems: 'center', gap: 12 },
  input: { backgroundColor: colors.surface, borderColor: '#cbdacf', borderWidth: 1, borderRadius: 12, paddingHorizontal: 13, paddingVertical: 12, fontSize: 15, color: colors.foreground, minHeight: 46 },
  choice: { paddingHorizontal: 13, minHeight: 40, borderRadius: 100, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, flexDirection: 'row', alignItems: 'center', gap: 6 },
  errorBox: { backgroundColor: '#fff2ef', borderColor: '#f0d3cc' },
  empty: { alignItems: 'center', paddingVertical: 28, paddingHorizontal: 15 },
  navRow: { flexDirection: 'row', alignItems: 'center', gap: 11, minHeight: 54, paddingVertical: 4 },
  navIcon: { width: 37, height: 37, borderRadius: 11, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.soft },
});
