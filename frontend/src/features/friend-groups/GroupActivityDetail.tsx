import { useLocalSearchParams } from 'expo-router';
import { Empty, ErrorText, Heading, NavRow, Screen, Skeleton } from '@/components/ui';
import { idSchema } from '@/infrastructure/supabase/contracts';
import { useData } from '@/lib/api';
import { ActivityCard } from './ActivityCard';
import { ActivityCommitment } from './ActivityCommitment';
import { useFriendGroup, useGroupActivities } from './api';
import { PostActivityActions } from './PostActivityActions';

export function GroupActivityDetail() {
  const { id: input } = useLocalSearchParams<{ id?: string }>();
  return <Screen back pageWidth={720}>
    <Heading title="그룹 약속" />
    <GroupActivity id={idSchema.safeParse(input).data} />
  </Screen>;
}

function GroupActivity({ id }: { id?: string }) {
  const group = useFriendGroup(Boolean(id));
  const room = group.data?.state === 'ACTIVE' && !group.data.introRequired ? group.data.room ?? '' : '';
  const activities = useGroupActivities(room);
  const now = useData('self').data?.now;
  const activity = activities.data?.find((item) => item.id === id);

  if (!id) return <Unavailable />;
  if (group.isPending || (room && activities.isPending)) return <Skeleton count={2} />;
  if (group.error || activities.error) return <ErrorText error={group.error ?? activities.error}
    retry={() => void (group.error ? group.refetch() : activities.refetch())} />;
  if (!activity) return <ActivityCommitment id={id} archived empty={<Unavailable />} />;
  const starts = activity.chosen ? activity.options[activity.chosen - 1] : undefined;
  const time = now ? Date.parse(now) : new Date().getTime();
  const finished = group.data?.engagement?.establishedActivity === id && !!starts && time >= Date.parse(starts) + activity.minutes * 60_000;
  return <>
    <ActivityCard key={activity.id + ':' + activity.choices.join(',')} activity={activity} room={room} now={now} />
    <PostActivityActions key={id} id={id} finished={finished} />
  </>;
}

function Unavailable() {
  return <Empty title="이 약속을 열 수 없어요" icon="calendar">
    <NavRow href="/" title="홈에서 내 그룹 보기" icon="home" />
  </Empty>;
}
