import { router } from 'expo-router';
import { Button, Card, ErrorText, Skeleton, T } from '@/components/ui';
import { useDiscoveryStories } from './api';
import { StoryPreview } from './StoryPreview';

export function DiscoveryStories() {
  const stories = useDiscoveryStories();
  if (stories.isPending) return <Skeleton count={1} />;
  if (stories.error) return <ErrorText error={stories.error} retry={() => void stories.refetch()} />;
  if (!stories.data?.length) return null;
  return <>
    <T type="h3" accessibilityRole="header">친구들의 스토리</T>
    {stories.data.map(({ id, nickname, story, canOpenProfile }) => <Card key={story.id}>
      <StoryPreview title={nickname} story={story} target={id} v7 />
      {canOpenProfile && <Button label="프로필 보기" variant="ghost" compact onPress={() => router.push({
        pathname: '/profile/[id]', params: { id, v7: '1' },
      })} />}
    </Card>)}
  </>;
}
