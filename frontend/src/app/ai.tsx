import { Redirect } from 'expo-router';
import { Screen, Skeleton } from '@/components/ui';
import { AiChat } from '@/features/ai/AiChat';
import { getLocalAiOrigin } from '@/features/ai/config';
import { useApp, useData } from '@/lib/api';

export default function AiRoute() {
  const uid = useApp((state) => state.uid);
  const ready = useApp((state) => state.ready);
  const self = useData('self');
  const origin = getLocalAiOrigin();
  if (!origin) return <Redirect href="/activities" />;
  if (!ready || (uid && self.isPending)) return <Screen back><Skeleton /></Screen>;
  if (!uid || !self.data?.active) return <Redirect href="/onboarding" />;
  return <AiChat key={uid} origin={origin} uid={uid} />;
}
