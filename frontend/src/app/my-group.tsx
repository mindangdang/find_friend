import { Redirect, useLocalSearchParams } from 'expo-router';
import { idSchema } from '@/infrastructure/supabase/contracts';

export default function LegacyGroup() {
  const { activity } = useLocalSearchParams<{ activity?: string }>();
  const id = idSchema.safeParse(activity).data;
  return <Redirect href={id ? { pathname: '/group-activity/[id]', params: { id } } : '/'} />;
}
