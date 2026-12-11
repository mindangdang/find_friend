import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { Badge, Button, Card, Row, T, useColors } from '@/components/ui';
import { useActivity } from '@/features/activities/api';
import { timeLabel } from '@/lib/format';
import type { Message } from '@/lib/types';

export function ChatMessageItem({ message, uid, groupId, canChat, showActivities, canPropose, onReply, onProfile, onReport }: {
  message: Message; uid: string | null; groupId: string; canChat: boolean; showActivities?: boolean; canPropose: boolean;
  onReply: (message: Message) => void; onProfile?: (id: string) => void; onReport: (id: string) => void;
}) {
  const colors = useColors();
  if (message.kind === 'SYSTEM') return <T type="caption" color={colors.textSecondary} style={{
    textAlign: 'center', borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, padding: 9, borderRadius: 11, marginBottom: 9,
  }}>{message.text}</T>;
  if (message.activityId && showActivities) return <ActivityMessage id={message.activityId} title={message.text} groupId={groupId}
    canPropose={canPropose} />;
  const author = message.author;
  const own = author === uid;
  return <View style={{ gap: 4, marginBottom: 8, alignSelf: own ? 'flex-end' : 'flex-start', maxWidth: '91%' }}>
    {!own && onProfile && author && message.name ? <Row>
      <Button label={message.name} compact variant="ghost" onPress={() => onProfile(author)} />
      <T type="caption" color={colors.textSecondary}>{timeLabel(message.createdAt)}</T>
    </Row> : <T type="caption" color={colors.textSecondary}>
      {own ? '나' : (message.name ?? '이전 구성원')} · {timeLabel(message.createdAt)}
    </T>}
    <View style={{
      backgroundColor: own ? colors.actionPrimary : colors.surface, paddingHorizontal: 12, paddingVertical: 9, borderRadius: 14, gap: 3,
    }}>
      {message.replyText ? <T numberOfLines={1} type="caption" color={own ? colors.actionForeground : colors.textSecondary}>
        ↳ {message.replyName ? message.replyName + ' · ' : ''}{message.replyText}
      </T> : null}
      <T color={own ? colors.actionForeground : colors.textPrimary}>{message.text}</T>
    </View>
    <Row style={{ flexWrap: 'wrap' }}>
      {canChat && author ? <Button label="답장" compact variant="ghost" onPress={() => onReply(message)} /> : null}
      {!own && <Button label="신고" compact variant="ghost" onPress={() => onReport(message.id)} />}
    </Row>
  </View>;
}

function ActivityMessage({ id, title, groupId, canPropose }: { id: string; title: string; groupId: string; canPropose: boolean }) {
  const activity = useActivity(id);
  const colors = useColors();
  return <Card style={{ marginBottom: 9, padding: 12 }}>
    <Badge icon="compass">공유한 놀거리</Badge>
    <T type="h3">{title}</T>
    {activity.data ? <Row style={{ flexWrap: 'wrap' }}>
      <Button label="활동 자세히" variant="ghost" compact onPress={() => router.push({ pathname: '/activity/[id]', params: { id } })} />
      {canPropose && activity.data.hasPublicPlace && <Button label="이 활동으로 약속 제안" variant="secondary" compact icon="calendar"
        onPress={() => router.push({ pathname: '/propose', params: { groupId, activity: id } })} />}
    </Row> : activity.isPending ? null : <T type="small" color={colors.textSecondary}>지금은 세부 정보를 열 수 없어요.</T>}
  </Card>;
}
