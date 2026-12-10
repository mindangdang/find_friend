import { useMutation, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { Pressable, View } from 'react-native';
import { feedback } from '@/design/theme';
import { refreshInvite } from '@/features/discovery/preferences';
import { supabase } from '@/infrastructure/supabase/client';
import { useApp, useCommand } from '@/lib/api';
import { mockMode } from '@/lib/config';
import { dateLabel } from '@/lib/format';
import type { Invite } from '@/lib/types';
import { Avatar } from '@/components/photos';
import { Badge, Button, Card, ErrorText, Icon, Row, T, useColors } from '@/components/ui';

export function InviteCard({ invite }: { invite: Invite }) {
  const colors = useColors();
  const uid = useApp((state) => state.uid);
  const cache = useQueryClient();
  const update = useCommand();
  const refresh = useMutation({
    mutationFn: async () => {
      const { state } = await refreshInvite(invite.id);
      if (state === 'checking' && !mockMode) {
        const { error } = await supabase.functions.invoke('transit-refresh');
        if (error) throw error;
      }
    },
    onSettled: () => cache.invalidateQueries({ queryKey: [uid, 'invites'] }),
  });
  const sender = invite.senderProfile;
  const tags = sender ? (sender.commonInterests.length ? sender.commonInterests : sender.interests) : [];
  const accepting = update.variables?.action === 'accept_invite';
  async function accept() {
    const uid = useApp.getState().uid;
    try {
      await update.mutateAsync({ action: 'accept_invite', body: { groupId: invite.id } });
    } catch {
      await cache.invalidateQueries({ queryKey: [uid, 'invites'] });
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
      {Boolean(invite.intentTitle) && <Badge icon="calendar">{invite.intentTitle}</Badge>}
      {Boolean(invite.description) && <T color={colors.textSecondary}>{invite.description}</T>}
    </View>
    {sender ? <Pressable accessibilityRole="button" accessibilityLabel={`${sender.nickname} 프로필 보기`} onPress={() => router.push({
      pathname: '/profile/[id]', params: { id: sender.id },
    })} style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}>
      <Row style={{ borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 12, gap: 10, minHeight: 58 }}>
        <Avatar path={sender.photo} name={sender.nickname} size={46} />
        <View style={{ flex: 1 }}>
          <T type="small" style={{ fontWeight: '800' }}>{sender.nickname}님이 초대했어요</T>
          <T type="caption" color={colors.textSecondary}>{sender.minutes ? `${sender.region} · 대중교통 ${sender.minutes}분` : sender.region}</T>
        </View>
        <Icon name="chevron-right" size={20} />
      </Row>
    </Pressable> : <T type="small">{invite.sender ? `${invite.sender}님이 초대했어요` : '모임에서 초대가 왔어요'}</T>}
    {tags.length > 0 && <Row style={{ flexWrap: 'wrap', gap: 5 }}>
      {tags.slice(0, 4).map((tag) => <Badge key={tag} icon={sender?.commonInterests.includes(tag) ? 'check' : undefined}>{tag}</Badge>)}
    </Row>}
    {invite.members.length > 0 && <T type="small" color={colors.textSecondary}>함께하는 친구 · {invite.members.map((member) => member.nickname).join(', ')}</T>}
    {invite.routeState !== 'ready' && <>
      <T color={colors.textSecondary} accessibilityLiveRegion="polite">{invite.routeState === 'checking'
        ? '이동 시간을 확인하고 있어요. 잠시 후 다시 확인해 주세요.'
        : '현재 모임에 참여할 수 없어요. 추천 조건이나 이동 시간이 바뀌었다면 다시 확인해 주세요.'}</T>
      <Button label="가입 조건 다시 확인" variant="secondary" icon="refresh-cw" busy={refresh.isPending}
        disabled={update.isPending} onPress={() => { update.reset(); refresh.mutate(); }} />
    </>}
    <ErrorText error={refresh.error} />
    <ErrorText error={update.error} />
    <Row>
      <View style={{ flex: 2 }}><Button label="초대 수락" icon="check" busy={update.isPending && accepting}
        disabled={invite.routeState !== 'ready' || refresh.isPending || (update.isPending && !accepting)} onPress={() => void accept()} /></View>
      <View style={{ flex: 1 }}><Button label="거절" variant="ghost" busy={update.isPending && !accepting} disabled={update.isPending && accepting}
        onPress={() => update.mutate({ action: 'decline_invite', body: { groupId: invite.id } })} /></View>
    </Row>
  </Card>;
}
