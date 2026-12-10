import { Conversations } from '@/features/activity-connections/Conversations';
import { JointRequestCards } from '@/features/joint-experiences/JointRequestCards';

export default function SocialTab() {
  return <Conversations jointRequests={<JointRequestCards />} />;
}
