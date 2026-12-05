import { router } from 'expo-router';
import type { Href } from 'expo-router';

import { Badge, Busy, Button, Card, useColors, Empty, ErrorText, Heading, Row, Screen, T } from '@/components/ui';
import { useCommand, useData } from '@/lib/api';
import { dateLabel } from '@/lib/format';

function destination(path: string | null, title: string): Href | undefined {
  if ((path === '/groups' && title === '새 모임 초대') ||
      (path === '/group-applications' && title === '모임 참여 신청 승인')) return '/friend-invites?kind=groups';
  if (path?.match(/^\/(groups|group-applications|(?:group|meeting|lightning|group-recruitment-settings)\/[a-f0-9-]+)$/)) return path as Href;
  return undefined;
}

export default function Notifications() {
  const colors = useColors();
  const notices = useData('notifications', {}, true, 15000);
  const update = useCommand();
  return <Screen back>
    <Heading title="알림" />
    <ErrorText error={update.error} />
    {notices.isPending ? <Busy /> : notices.error ? <ErrorText error={notices.error} retry={() => void notices.refetch()} /> :
      !notices.data?.length ? <Empty title="새 알림이 없어요" icon="bell" /> : notices.data.map((item) => <Card key={item.id}>
        <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}><T type="h3">{item.title}</T>{!item.read_at && <Badge>새 알림</Badge>}</Row>
        <T>{item.body}</T><T type="caption" color={colors.textSecondary}>{dateLabel(item.created_at)}</T>
        <Button label={item.path ? '내용 보기' : '읽음 표시'} variant="ghost" compact
          disabled={update.isPending} onPress={() => update.mutate({ action: 'read_notification', body: { id: item.id } },
            { onSuccess: () => {
              const target = destination(item.path, item.title);
              if (target) router.push(target);
            } })} />
      </Card>)}
  </Screen>;
}
