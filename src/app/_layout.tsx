import '../design/global.css';
import { QueryClientProvider } from '@tanstack/react-query';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { observeSession, queryClient, useApp, useData } from '@/lib/api';
import { ThemeProvider, useColors } from '@/design/theme';
import type { Self } from '@/lib/types';

export default function Layout() {
  useEffect(observeSession, []);
  return <SafeAreaProvider><QueryClientProvider client={queryClient}>
    <ThemeProvider><Routes /></ThemeProvider>
  </QueryClientProvider></SafeAreaProvider>;
}

function Routes() {
  const colors = useColors();
  const ready = useApp((state) => state.ready);
  const uid = useApp((state) => state.uid);
  const self = useData<Self>('self');
  const checkingSession = !ready || Boolean(uid && self.isPending);
  return <>
    <StatusBar style={colors.dark ? 'light' : 'dark'} />
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }}>
    <Stack.Screen name="(tabs)" />
    <Stack.Screen name="onboarding" options={{ presentation: 'modal' }} />
    <Stack.Protected guard={checkingSession || Boolean(self.data?.active)} redirectTo="/onboarding">
      <Stack.Screen name="create-group" options={{ presentation: 'modal' }} />
      <Stack.Screen name="propose" options={{ presentation: 'modal' }} />
      <Stack.Screen name="payment" options={{ presentation: 'modal' }} />
      <Stack.Screen name="checkin" options={{ presentation: 'modal' }} />
      <Stack.Screen name="group/[id]" />
      <Stack.Screen name="meeting/[id]" />
      <Stack.Screen name="profile/[id]" />
      <Stack.Screen name="report" />
      <Stack.Screen name="dispute" />
      <Stack.Screen name="notifications" />
      <Stack.Screen name="settings" />
      <Stack.Protected guard={checkingSession || Boolean(self.data?.admin)} redirectTo="/me">
        <Stack.Screen name="moderation" />
      </Stack.Protected>
    </Stack.Protected>
  </Stack></>;
}
