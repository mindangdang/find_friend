import '../design/global.css';
import { QueryClientProvider } from '@tanstack/react-query';
import { Stack, type ErrorBoundaryProps } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { observeSession, queryClient, supabase, useApp, useData } from '@/lib/api';
import { ThemeProvider, useColors } from '@/design/theme';
import { useDiscoveryRevisions } from '@/features/discovery/api';
import { getLocalAiOrigin } from '@/features/ai/config';
import { usePilotVisit } from '@/features/social-profile/pilot-api';
import { mockMode, pilotOrigin } from '@/lib/config';
import { reportBrowserFailure } from '@/lib/monitoring';
import { Button, Heading, Screen } from '@/components/ui';

export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  useEffect(() => reportBrowserFailure('route', error), [error]);
  return <SafeAreaProvider><ThemeProvider><Screen header={false}>
    <Heading title="화면을 열지 못했어요" subtitle="잠시 후 다시 시도해 주세요." />
    <Button label="다시 시도" onPress={() => void retry()} />
  </Screen></ThemeProvider></SafeAreaProvider>;
}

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
  const self = useData('self');
  const active = self.data?.active;
  useDiscoveryRevisions(uid, active);
  usePilotVisit(uid, active);
  useEffect(() => {
    if (!uid || !active) return;
    const channel = supabase.channel(`privacy:${uid}`).on('postgres_changes', {
      event: '*', schema: 'public', table: 'chat_policy_revisions', filter: `viewer=eq.${uid}`,
    }, () => {
      useApp.getState().clear();
      void Promise.all(['discovery_map', 'profile', 'group', 'groups', 'group_candidates', 'invites', 'notifications', 'chatPolicy', 'activity_detail', 'activity_feed', 'group_experience', 'memory_photos', 'story_peer', 'social_profile', 'social_wishlist', 'group_recruitment', 'story_discovery', 'story_photo', 'photo', 'v7_discovery', 'v7_proposal', 'v7_relationship', 'experience_programs', 'v82_people', 'v82_program_summary', 'joint_experience', 'discovery_preview', 'community_activity_summary', 'activity_connections', 'activity_card_facts', 'friend_group', 'friend_activity', 'friend_commitment', 'friend_program', 'friend_points', 'socialing', 'socialing-peers', 'socialing-shares', 'socialing-benefits'].map((action) =>
        queryClient.resetQueries({ queryKey: [uid, action] })));
    }).subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [uid, active]);
  const checkingSession = !ready || Boolean(uid && self.isPending);
  return <>
    <StatusBar style={colors.dark ? 'light' : 'dark'} />
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }}>
    <Stack.Screen name="(tabs)" />
    <Stack.Screen name="try-together" />
    <Stack.Screen name="experiences/index" />
    <Stack.Screen name="experiences/[id]" />
    <Stack.Screen name="discover-search" />
    <Stack.Screen name="discover" />
    <Stack.Screen name="auth-callback" />
    <Stack.Screen name="socialing-welcome" />
    <Stack.Screen name="socialing-invite/[token]" />
    <Stack.Screen name="payment-return" />
    <Stack.Screen name="onboarding" options={{ presentation: 'modal' }} />
    <Stack.Protected guard={Boolean(pilotOrigin) && (checkingSession ||
      Boolean(self.data?.admin || self.data?.contentOperator || self.data?.supplierOperator))} redirectTo="/onboarding">
      <Stack.Screen name="pilot-operations" />
    </Stack.Protected>
    <Stack.Protected guard={checkingSession || Boolean(self.data?.active)} redirectTo="/onboarding">
      <Stack.Screen name="socialing" />
      <Stack.Screen name="socialing-group/[id]" />
      <Stack.Screen name="benefit-redemption" />
      <Stack.Screen name="connections" />
      <Stack.Screen name="my-group" />
      <Stack.Screen name="social-action" />
      <Stack.Screen name="conversations" />
      <Stack.Screen name="group-activity/[id]" />
      <Stack.Screen name="meetings" />
      <Stack.Screen name="profile-edit" />
      <Stack.Screen name="activity-region" />
      <Stack.Screen name="photo-change" />
      <Stack.Screen name="my-applications" />
      <Stack.Screen name="activity-history" />
      <Stack.Screen name="activity/[id]" />
      <Stack.Screen name="activity-conversation/[id]" />
      <Stack.Screen name="activity-library" />
      <Stack.Screen name="experience-session/[id]" />
      <Stack.Screen name="people" />
      <Stack.Screen name="joint-experience" />
      <Stack.Screen name="joint-requests" />
      <Stack.Screen name="direct-proposal" />
      <Stack.Screen name="experience-partners" />
      <Stack.Screen name="experience-operations/index" />
      <Stack.Screen name="experience-operations/[id]" />
      <Stack.Protected guard={Boolean(getLocalAiOrigin())} redirectTo="/activities">
        <Stack.Screen name="ai" />
      </Stack.Protected>
      <Stack.Screen name="meeting-proposal/[id]" />
      <Stack.Screen name="market-admin" />
      <Stack.Screen name="activity-search" />
      <Stack.Screen name="friend-invites" />
      <Stack.Screen name="friends" />
      <Stack.Screen name="lightning/[id]" />
      <Stack.Screen name="lightning-new" />
      <Stack.Screen name="group-experience" />
      <Stack.Screen name="content-admin" />
      <Stack.Screen name="create-group" options={{ presentation: 'modal' }} />
      <Stack.Screen name="propose" options={{ presentation: 'modal' }} />
      <Stack.Screen name="payment" options={{ presentation: 'modal' }} />
      <Stack.Screen name="checkin" options={{ presentation: 'modal' }} />
      <Stack.Screen name="group/[id]" />
      <Stack.Screen name="groups" />
      <Stack.Screen name="group-applications" />
      <Stack.Screen name="group-recruitment/[id]" />
      <Stack.Screen name="group-recruitment-settings/[id]" />
      <Stack.Screen name="meeting/[id]" />
      <Stack.Screen name="profile/[id]" />
      <Stack.Screen name="report" />
      <Stack.Screen name="dispute" />
      <Stack.Protected guard={mockMode} redirectTo="/activities">
        <Stack.Screen name="legacy-friend-discovery" />
        <Stack.Screen name="people-and-activities" />
        <Stack.Screen name="people-settings" />
        <Stack.Screen name="availability" />
        <Stack.Screen name="meeting-opportunities" />
        <Stack.Screen name="meet-together-settings" />
        <Stack.Screen name="story" />
        <Stack.Screen name="meeting-intent" />
        <Stack.Screen name="group-discovery" />
      </Stack.Protected>
      <Stack.Screen name="notifications" />
      <Stack.Screen name="settings" />
      <Stack.Protected guard={checkingSession || Boolean(self.data?.admin)} redirectTo="/me">
        <Stack.Screen name="moderation" />
      </Stack.Protected>
    </Stack.Protected>
  </Stack></>;
}
