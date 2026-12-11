import { Redirect, useLocalSearchParams } from 'expo-router';
import FriendGroupHome from '@/features/friend-groups/FriendGroupHome';
import { idSchema } from '@/infrastructure/supabase/contracts';

export default function LegacyGroup() {
  const { activity, member, section } = useLocalSearchParams<{ activity?: string; member?: string; section?: string }>();
  const id = idSchema.safeParse(activity).data;
  return id ? <Redirect href={{ pathname: '/group-activity/[id]', params: { id } }} />
    : <FriendGroupHome manage member={idSchema.safeParse(member).data} section={section} />;
}
