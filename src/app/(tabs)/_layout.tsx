import { Redirect, Tabs } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { useApp, useData } from '@/lib/api';
import { Busy, colors, ErrorText, Icon, Screen } from '@/components/ui';
import type { IconName } from '@/components/ui';
import type { Self } from '@/lib/types';

const tabs: { name: string; label: string; icon: IconName }[] = [
  { name: 'index', label: '홈', icon: 'home' }, { name: 'groups', label: '그룹', icon: 'users' },
  { name: 'meetings', label: '약속', icon: 'calendar' }, { name: 'me', label: '마이페이지', icon: 'user' },
];

export default function TabLayout() {
  const ready = useApp((state) => state.ready);
  const uid = useApp((state) => state.uid);
  const self = useData<Self>('self');
  if (!ready || (uid && self.isPending)) return <View style={styles.loading}><Busy /></View>;
  if (!uid) return <Redirect href="/onboarding" />;
  if (self.error) return <Screen header={false}><ErrorText error={self.error} retry={() => void self.refetch()} /></Screen>;
  if (!self.data?.active) return <Redirect href="/onboarding" />;
  return <Tabs screenOptions={{
    headerShown: false, tabBarActiveTintColor: colors.green, tabBarInactiveTintColor: colors.light,
    tabBarStyle: styles.bar, tabBarItemStyle: styles.item, tabBarLabelStyle: styles.label,
    tabBarLabelPosition: 'below-icon',
  }}>
    {tabs.map((tab) => <Tabs.Screen key={tab.name} name={tab.name} options={{
      title: tab.label, tabBarIcon: ({ color, focused }) => <View style={[styles.tabIcon, focused && { backgroundColor: colors.soft }]}><Icon name={tab.icon} color={color} size={20} /></View>,
    }} />)}
  </Tabs>;
}

const styles = StyleSheet.create({
  loading: { flex: 1, backgroundColor: colors.bg },
  bar: { backgroundColor: 'white', borderTopColor: colors.border, minHeight: 67, justifyContent: 'center' },
  item: { paddingTop: 6, paddingBottom: 4, maxWidth: 200 },
  label: { fontWeight: '700', fontSize: 12 },
  tabIcon: { minWidth: 43, height: 30, alignItems: 'center', justifyContent: 'center', borderRadius: 12 },
});
