import { router } from 'expo-router';
import type { Href } from 'expo-router';

import { Badge, Busy, Button, Card, useColors, Empty, ErrorText, Heading, Row, Screen, T } from '@/components/ui';
import { idSchema } from '@/infrastructure/supabase/contracts';
import { useCommand, useData } from '@/lib/api';
import { dateLabel } from '@/lib/format';

function destination(path: string | null, title: string): Href | undefined {
  if ((path === '/groups' && title === '새 모임 초대') ||
      (path === '/group-applications' && title === '모임 참여 신청 승인')) return '/friend-invites?kind=groups';
  if (path === '/joint-requests') return { pathname: '/social', params: { section: 'requests', request: 'joint' } };
  if (path === '/conversations') return { pathname: '/social', params: { section: title.includes('수락') ? 'chats' : 'requests' } };
  if (path === '/my-group') return '/';
  const activity = idSchema.safeParse(path?.match(/^\/my-group\?activity=([^&]+)$/)?.[1]);
  if (activity.success) return { pathname: '/group-activity/[id]', params: { id: activity.data } };
  if (path === '/social?section=requests' || path === '/settings?section=privacy' || path === '/groups' || path === '/group-applications') return path;
  const detail = path?.match(/^\/(?:experience-session|experiences|group-activity|group|meeting|lightning|group-recruitment-settings)\/([^/]+)$/);
  if (path && detail && idSchema.safeParse(detail[1]).success) return path as Href;
  return undefined;
}

export default function NotificationsScreen() {
  const colors = useColors();
  const notices = useData('notifications', {}, true, 15000);
  const update = useCommand();
  return <Screen back>
    <Heading title="알림" />
    <ErrorText error={update.error} />
    {notices.isPending ? <Busy /> : notices.error ? <ErrorText error={notices.error} retry={() => void notices.refetch()} /> :
      !notices.data?.length ? <Empty title="새 알림이 없어요" icon="bell" /> : notices.data.map((item) => {
      const target = destination(item.path, item.title);
      return <Card key={item.id} testID="notification-card">
        <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}><T type="h3">{item.title}</T>{!item.read_at && <Badge>새 알림</Badge>}</Row>
        <T>{item.body}</T><T type="caption" color={colors.textSecondary}>{dateLabel(item.created_at)}</T>
        {(Boolean(target) || !item.read_at) && <Button label={target ? '내용 보기' : '읽음 표시'} variant="ghost" compact
          disabled={update.isPending} onPress={() => {
            if (item.read_at && target) return router.push(target);
            update.mutate({ action: 'read_notification', body: { id: item.id } },
              { onSuccess: () => { if (target) router.push(target); } });
          }} />}
      </Card>;
    })}
  </Screen>;
}
