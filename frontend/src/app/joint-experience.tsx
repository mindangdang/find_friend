import { Redirect, useLocalSearchParams } from 'expo-router';
import { jointActivityParams } from '@/features/experience-programs/activity-search';

export default function LegacyJointExperience() {
  return <Redirect href={{ pathname: '/activities', params: jointActivityParams(useLocalSearchParams()) }} />;
}
