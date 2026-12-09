import { Redirect, Tabs } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { GlassSurface } from '@/components/glass';
import { Busy, ErrorText, Icon, Screen, useColors } from '@/components/ui';
import type { IconName } from '@/components/ui';
import { layout } from '@/design/tokens';
import { useApp, useData } from '@/lib/api';

type Destination = { name: string; label: string; icon: IconName };

const tabs: Destination[] = [
  { name: 'index', label: '홈', icon: 'home' },
  { name: 'my-group', label: '내 그룹', icon: 'users' },
  { name: 'activities', label: '활동', icon: 'calendar' },
  { name: 'conversations', label: '대화', icon: 'message-circle' },
  { name: 'me', label: '내 정보', icon: 'user' },
];

export default function TabLayout() {
  const colors = useColors();
  const inset = useSafeAreaInsets();
  const ready = useApp((state) => state.ready);
  const uid = useApp((state) => state.uid);
  const self = useData('self');
  if (!ready || (uid && self.isPending)) return <View style={{ flex: 1, backgroundColor: colors.background }}><Busy /></View>;
  if (!uid) return <Redirect href={"/experiences"} />;
  if (self.error) return <Screen header={false}><ErrorText error={self.error} retry={() => void self.refetch()} /></Screen>;
  if (!self.data?.active) return <Redirect href="/onboarding" />;
  return <Tabs screenOptions={{
    headerShown: false, tabBarActiveTintColor: colors.textPrimary, tabBarInactiveTintColor: colors.textSecondary,
    tabBarHideOnKeyboard: true,
    tabBarStyle: [styles.bar, { bottom: Math.max(inset.bottom, 10) }],
    tabBarItemStyle: styles.item, tabBarLabelStyle: styles.label, tabBarLabelPosition: 'below-icon',
    tabBarBackground: () => <GlassSurface pointerEvents="none" style={StyleSheet.absoluteFill} />,
  }} safeAreaInsets={{ bottom: 0 }}>
    <Tabs.Screen name="meetings" options={{ href: null }} />
    <Tabs.Screen name="connections" options={{ href: null }} />
    {tabs.map((tab) => <Tabs.Screen key={tab.name} name={tab.name} options={{
      title: tab.label,
      tabBarAccessibilityLabel: tab.label,
      tabBarIcon: ({ color, focused }) => <View style={[styles.tabIcon, focused && { backgroundColor: colors.surfaceSubtle }]}>
        <Icon name={tab.icon} color={color} size={19} />
      </View>,
    }} />)}
  </Tabs>;
}

const styles = StyleSheet.create({
  bar: {
    position: 'absolute', width: '94%', maxWidth: layout.dockWidth, marginHorizontal: 'auto',
    height: layout.tabsHeight, minHeight: layout.tabsHeight, borderTopWidth: 0, elevation: 0,
    borderRadius: layout.glassRadius, backgroundColor: 'transparent', paddingHorizontal: 8,
  },
  item: { minHeight: 48, paddingVertical: 6 },
  label: { fontWeight: '700', fontSize: 12 },
  tabIcon: { minWidth: 41, height: 30, alignItems: 'center', justifyContent: 'center', borderRadius: 14 },
});
