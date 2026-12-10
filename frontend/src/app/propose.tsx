import { useLocalSearchParams } from 'expo-router';
import { ProposeScreen, type ProposeParams } from '@/features/meetings/ProposeScreen';

export default function Propose() {
  const params = useLocalSearchParams<ProposeParams>();
  return <ProposeScreen {...params} />;
}
