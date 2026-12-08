import { Redirect, Tabs } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { GlassSurface } from '@/components/glass';
import { Busy, ErrorText, Icon, Screen, useColors } from '@/components/ui';
import type { IconName } from '@/components/ui';
import { useExperienceFlags } from '@/features/activities/api';
import { v7Enabled } from '@/features/meeting-opportunities/config';
import { layout } from '@/design/tokens';
import { useApp, useData } from '@/lib/api';

import { v81Enabled } from '@/features/experience-programs/contract';

type Destination = { name: string; label: string; icon: IconName; hidden?: boolean };

const legacyTabs: { name: string; label: string; icon: IconName }[] = [
  { name: 'index', label: '친구', icon: 'users' }, { name: 'activities', label: '놀거리', icon: 'compass' }, { name: 'groups', label: '그룹', icon: 'layers' },
  { name: 'meetings', label: '약속', icon: 'calendar' }, { name: 'me', label: '내 정보', icon: 'user' },
];

const discoveryTabs: Destination[] = [
  { name: 'index', label: '발견', icon: 'search' },
  { name: 'meetings', label: '약속', icon: 'calendar' },
  { name: 'activities', label: '놀거리', icon: 'compass' },
  { name: 'connections', label: '친구', icon: 'users' },
  { name: 'me', label: '내 정보', icon: 'user' },
  { name: 'groups', label: '그룹', icon: 'layers', hidden: true },
];
const experienceTabs: Destination[] = [
  { name: 'index', label: '발견', icon: 'search' },
  { name: 'activities', label: '활동', icon: 'compass' },
  { name: 'meetings', label: '내 일정', icon: 'calendar' },
  ...discoveryTabs.slice(3),
];
const tabs: Destination[] = v81Enabled ? experienceTabs : v7Enabled ? discoveryTabs : [
  ...legacyTabs, { name: 'connections', label: '친구', icon: 'users', hidden: true },
];

export default function TabLayout() {
  const colors = useColors();
  const inset = useSafeAreaInsets();
  const ready = useApp((state) => state.ready);
  const uid = useApp((state) => state.uid);
  const self = useData('self');
  const flags = useExperienceFlags(Boolean(self.data?.active));
  if (!ready || (uid && self.isPending)) return <View style={{ flex: 1, backgroundColor: colors.background }}><Busy /></View>;
  if (!uid) return <Redirect href={v81Enabled ? "/experiences" : "/onboarding"} />;
  if (self.error) return <Screen header={false}><ErrorText error={self.error} retry={() => void self.refetch()} /></Screen>;
  if (!self.data?.active) return <Redirect href="/onboarding" />;
  if (!v81Enabled && flags.isPending) return <View style={{ flex: 1, backgroundColor: colors.background }}><Busy /></View>;
  return <Tabs screenOptions={{
    headerShown: false, tabBarActiveTintColor: colors.textPrimary, tabBarInactiveTintColor: colors.textSecondary,
    tabBarHideOnKeyboard: true,
    tabBarStyle: [styles.bar, { bottom: Math.max(inset.bottom, 10) }],
    tabBarItemStyle: styles.item, tabBarLabelStyle: styles.label, tabBarLabelPosition: 'below-icon',
    tabBarBackground: () => <GlassSurface pointerEvents="none" style={StyleSheet.absoluteFill} />,
  }} safeAreaInsets={{ bottom: 0 }}>
    {tabs.map((tab) => <Tabs.Screen key={tab.name} name={tab.name} options={{
      title: tab.label, href: tab.hidden || (!v81Enabled && tab.name === 'activities' && !flags.data?.activities) ? null : undefined,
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
