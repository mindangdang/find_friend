import { BlurTargetView } from 'expo-blur';
import { Link, router, type Href } from 'expo-router';
import { useEffect, useRef, useState, type ComponentProps, type ElementRef, type ReactNode } from 'react';
import { AccessibilityInfo, Animated, Easing, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useColors } from '@/design/theme';
import { layout } from '@/design/tokens';
import { appName } from '@/lib/config';
import { GlassSurface } from '../glass';
import { IconButton } from './controls';
import { Icon, Row, T, type IconName } from './primitives';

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
  header: { alignItems: 'center' },
  headerInner: { width: '100%', maxWidth: layout.maxWidth, minHeight: 69, justifyContent: 'space-between', paddingHorizontal: layout.gutter },
  brand: { gap: 8 },
  brandIcon: { width: 34, height: 34, borderRadius: 11, justifyContent: 'center', alignItems: 'center' },
  headerLocation: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 48, flexShrink: 1 },
  heading: { justifyContent: 'space-between', alignItems: 'center', gap: 12 },
  navRow: { flexDirection: 'row', alignItems: 'center', gap: 11, minHeight: 54, paddingVertical: 4 },
  navIcon: { width: 37, height: 37, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
});
