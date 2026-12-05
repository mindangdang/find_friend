import { Redirect, useLocalSearchParams } from 'expo-router';
import Availability from '@/features/experiences/Availability';

export default function AvailabilityRoute() {
  const { groupId, legacy } = useLocalSearchParams<{ groupId?: string; legacy?: string }>();
  return groupId || legacy === 'manage' ? <Availability /> : <Redirect href="/story?kind=bored" />;
}
