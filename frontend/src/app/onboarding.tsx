import { useLocalSearchParams } from 'expo-router';
import { OnboardingScreen, type OnboardingParams } from '@/features/social-profile/OnboardingScreen';

export default function Onboarding() {
  const params = useLocalSearchParams<OnboardingParams>();
  return <OnboardingScreen {...params} />;
}
