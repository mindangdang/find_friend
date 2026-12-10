import { Redirect, useLocalSearchParams } from 'expo-router';
import { ErrorText, Screen, Skeleton } from '@/components/ui';
import { Explore } from '@/features/discovery/Explore';
import { idSchema } from '@/infrastructure/supabase/contracts';
import { useApp, useData } from '@/lib/api';

export default function LegacyFriendDiscovery() {
  const { activity, available, searchId } = useLocalSearchParams<{ activity?: string; available?: string; searchId?: string }>();
  const initialSearch = useApp((state) => searchId ? state.searches[searchId] : undefined);
  const self = useData('self');
  if (!self.data) return <Screen back>{self.error ? <ErrorText error={self.error} retry={() => void self.refetch()} /> : <Skeleton />}</Screen>;
  if (self.data.socialMode !== 'E') return <Redirect href="/friends" />;
  return <Explore key={self.data.id} me={self.data} initialSearch={initialSearch}
    activity={idSchema.safeParse(activity).data} available={available === 'yes'} />;
}
