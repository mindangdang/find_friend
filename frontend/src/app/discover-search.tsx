import { Redirect, useLocalSearchParams } from 'expo-router';
import { Busy } from '@/components/ui';
import { useApp, useData } from '@/lib/api';
import { legacySearchParams } from '@/features/experience-programs/activity-search';

export default function LegacyDiscovery() {
  const input = useLocalSearchParams();
  const ready = useApp((state) => state.ready);
  const uid = useApp((state) => state.uid);
  const self = useData('self');
  if (!ready || (uid && self.isPending)) return <Busy />;
  return <Redirect href={{ pathname: self.data?.active ? '/activities' : '/experiences', params: legacySearchParams(input) }} />;
}
