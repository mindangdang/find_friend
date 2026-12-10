import { useLocalSearchParams } from 'expo-router';
import { MeetingsScreen, type MeetingsParams } from '@/features/meetings/MeetingsScreen';

export default function Meetings() {
  const params = useLocalSearchParams<MeetingsParams>();
  return <MeetingsScreen {...params} />;
}
