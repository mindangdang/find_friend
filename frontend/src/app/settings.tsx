import { useLocalSearchParams } from 'expo-router';
import { SettingsScreen, type SettingsParams } from '@/features/social-profile/SettingsScreen';

export default function Settings() {
  const params = useLocalSearchParams<SettingsParams>();
  return <SettingsScreen {...params} />;
}
