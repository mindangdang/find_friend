import Activities from '@/features/activities/Activities';
import ProgramCatalog from '@/features/experience-programs/ProgramCatalog';
import { v81Enabled } from '@/features/experience-programs/contract';

export default function ActivitiesTab() {
  return v81Enabled ? <ProgramCatalog mode="activities" /> : <Activities />;
}
