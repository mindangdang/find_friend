import { ActivityConversation } from '@/features/activity-connections/Conversations';
import { ActivityForm } from '@/features/friend-groups/ActivityForm';
import { useData } from '@/lib/api';

export default function ConversationRoute() {
  const clock = useData('self').data?.now;
  return <ActivityConversation pairForm={(room, peer, close) =>
    <ActivityForm room={room} peer={peer} now={clock} groupSize={2} close={close} />} />;
}
