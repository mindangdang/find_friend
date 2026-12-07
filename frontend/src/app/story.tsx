import { useLocalSearchParams } from 'expo-router';
import { StoryEditor } from '@/features/social-stories/StoryEditor';
import { useApp } from '@/lib/api';

export default function StoryScreen() {
  const { kind, v7 } = useLocalSearchParams<{ kind?: string; v7?: string }>();
  const uid = useApp((state) => state.uid);
  return <StoryEditor key={`${uid}:${v7}`} uid={uid ?? ''} preferred={kind} v7={v7 === '1'} />;
}
