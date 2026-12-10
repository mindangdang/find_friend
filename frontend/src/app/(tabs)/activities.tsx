import { useLocalSearchParams } from 'expo-router';
import ProgramCatalog from '@/features/experience-programs/ProgramCatalog';
import { jointActivityParams } from '@/features/experience-programs/activity-search';
import { JointExperience } from '@/features/joint-experiences/JointExperience';
import { useApp } from '@/lib/api';

export default function ActivitiesTab() {
  const input = useLocalSearchParams();
  const context = jointActivityParams(input);
  const uid = useApp((state) => state.uid);
  return context.peer || context.cohort ? <JointExperience key={JSON.stringify([uid, context])} {...context} /> : <ProgramCatalog mode="activities" />;
}
