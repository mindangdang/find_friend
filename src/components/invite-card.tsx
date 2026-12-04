import { router } from 'expo-router';
import { Pressable, View } from 'react-native';
import { feedback } from '@/design/theme';
import { useApp, useCommand } from '@/lib/api';
import { dateLabel } from '@/lib/format';
import type { Invite } from '@/lib/types';
import { Avatar } from './photos';
import { Badge, Button, Card, ErrorText, Icon, Row, T, useColors } from './ui';

export function InviteCard({ invite }: { invite: Invite }) {
  const colors = useColors();
  const update = useCommand();
  const sender = invite.senderProfile;
  const tags = sender ? (sender.commonInterests.length ? sender.commonInterests : sender.interests) : [];
  const accepting = update.variables?.action === 'accept_invite';
  async function accept() {
    const uid = useApp.getState().uid;
    try {
      await update.mutateAsync({ action: 'accept_invite', body: { groupId: invite.id } });
    } catch {
      return;
    }
    if (uid && uid === useApp.getState().uid) {
      feedback('success');
      router.push({ pathname: '/group/[id]', params: { id: invite.id } });
    }
  }
  return <Card style={{ borderTopColor: colors.actionPrimary, borderTopWidth: 3, padding: 17, gap: 13 }}>
    <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
      <Badge tone="strong" icon="mail">그룹 초대</Badge>
      <T type="caption" color={colors.textSecondary}>{dateLabel(invite.date)} · 참여 {invite.members.length + 1}명</T>
    </Row>
    <View style={{ gap: 3 }}>
      <T type="h2" accessibilityRole="header">{invite.name}</T>
      {Boolean(invite.description) && <T color={colors.textSecondary}>{invite.description}</T>}
    </View>
    {sender ? <Pressable accessibilityRole="button" accessibilityLabel={`${sender.nickname} 프로필 보기`} onPress={() => router.push({
      pathname: '/profile/[id]', params: { id: sender.id },
    })} style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}>
      <Row style={{ borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 12, gap: 10, minHeight: 58 }}>
        <Avatar path={sender.photo} name={sender.nickname} size={46} />
        <View style={{ flex: 1 }}>
          <T type="small" style={{ fontWeight: '800' }}>{sender.nickname}님이 초대했어요</T>
          <T type="caption" color={colors.textSecondary}>{sender.region} · 대중교통 {sender.minutes}분</T>
        </View>
        <Icon name="chevron-right" size={20} />
      </Row>
    </Pressable> : <T type="small">{invite.sender ?? '모임 친구'}님이 초대했어요</T>}
    {tags.length > 0 && <Row style={{ flexWrap: 'wrap', gap: 5 }}>
      {tags.slice(0, 4).map((tag) => <Badge key={tag} icon={sender?.commonInterests.includes(tag) ? 'check' : undefined}>{tag}</Badge>)}
    </Row>}
    {invite.members.length > 0 && <T type="small" color={colors.textSecondary}>함께하는 친구 · {invite.members.map((member) => member.nickname).join(', ')}</T>}
    <ErrorText error={update.error} />
    <Row>
      <View style={{ flex: 2 }}><Button label="초대 수락" icon="check" busy={update.isPending && accepting}
        disabled={update.isPending && !accepting} onPress={() => void accept()} /></View>
      <View style={{ flex: 1 }}><Button label="거절" variant="ghost" busy={update.isPending && !accepting} disabled={update.isPending && accepting}
        onPress={() => update.mutate({ action: 'decline_invite', body: { groupId: invite.id } })} /></View>
    </Row>
  </Card>;
}
