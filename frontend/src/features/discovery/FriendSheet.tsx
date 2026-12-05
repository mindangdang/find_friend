import { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { Avatar } from '@/components/photos';
import { Badge, Button, IconButton, Row, T, useColors } from '@/components/ui';
import { StoryPreview } from '@/features/social-stories/StoryPreview';
import { activityLabels, intentLabels } from '@/features/meeting-intents/api';
import { IntentSummary } from '@/features/meeting-intents/IntentSummary';
import { dateLabel } from '@/lib/format';
import { useCommand } from '@/lib/api';
import type { Person } from '@/lib/types';

type Props = { friends: Person[]; name: string; selected: Person[]; onToggle: (friend: Person) => void; onLightning?: (friend: Person) => void; onClose: () => void };

export function FriendSheet({ friends, name, selected, onToggle, onLightning, onClose }: Props) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const [visibleFriend, setVisibleFriend] = useState(friends.length === 1 ? friends[0].id : undefined);
  const [confirmBlock, setConfirmBlock] = useState(false);
  const block = useCommand();
  const friend = friends.find((item) => item.id === visibleFriend);
  const active = Boolean(friend && selected.some(({ id }) => id === friend.id));
  return <Modal transparent animationType="none" visible onRequestClose={onClose}>
    <View style={styles.modal}>
      <Pressable accessibilityRole="button" accessibilityLabel="친구 정보 닫기" style={[StyleSheet.absoluteFill, { backgroundColor: colors.shadow, opacity: 0.42 }]} onPress={onClose} />
      <View accessibilityViewIsModal style={[styles.sheet, { backgroundColor: colors.surface, borderColor: colors.border, paddingBottom: Math.max(insets.bottom, 16) }]}>
        <Row style={{ justifyContent: 'space-between' }}>
          <T type="h3" accessibilityRole="header">{friend ? '친구 프로필' : name}</T>
          <IconButton label="닫기" name="x" onPress={onClose} />
        </Row>
        {friends.length > 1 && <ScrollView horizontal snapToInterval={84} decelerationRate="fast"
          accessibilityLabel="생활권 친구 사진" style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 6, paddingVertical: 5 }}>
          {friends.map((item) => <Pressable key={item.id} accessibilityRole="button"
            accessibilityLabel={`${item.nickname} 살펴보기`} accessibilityState={{ selected: item.id === friend?.id }}
            onPress={() => { setVisibleFriend(item.id); setConfirmBlock(false); block.reset(); }}
            style={[styles.item, { borderColor: item.id === friend?.id ? colors.borderStrong : colors.border }]}>
            <Avatar name={item.nickname} path={item.photo} size={48 + (item.intent?.intensity ?? 0) * 3} />
            <T type="small" numberOfLines={1}>{item.nickname}</T>
          </Pressable>)}
        </ScrollView>}
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 12, paddingBottom: 8 }}>
          {friend ? <>
            <Row style={{ alignItems: 'flex-start' }}>
              <Avatar name={friend.nickname} path={friend.photo} size={60} />
              <View style={{ flex: 1, gap: 4 }}>
                <T type="title">{friend.nickname} <T type="body">{friend.age}세</T></T>
                <T color={colors.textSecondary}>{friend.region}{friend.minutes === null ? '' : ` · 대중교통 ${friend.minutes}분 이내`}</T>
              </View>
            </Row>
            <Row style={{ flexWrap: 'wrap' }}><Badge icon="check-circle">본인·얼굴 인증</Badge><Badge>{onLightning ? '함께 만났던 친구' : 'I 모드'}</Badge></Row>
            {friend.intents?.length ? <IntentSummary items={friend.intents} /> : friend.intent && <View>
              <T type="h3">{friend.intent.title ?? activityLabels[friend.intent.activity]}</T>
              <T>{intentLabels[friend.intent.intensity]}</T>
              <T type="caption" color={colors.textSecondary}>{dateLabel(friend.intent.startsAt)}부터 {dateLabel(friend.intent.endsAt)}까지</T>
            </View>}
            {friend.story && <StoryPreview key={friend.story.id} story={friend.story} target={friend.id} />}
            <T>{friend.bio}</T>
            {Boolean(friend.commonActivities?.length) && <Row style={{ flexWrap: 'wrap' }}>
              {friend.commonActivities?.map((item) => <Badge key={item} icon="check">{item}</Badge>)}
            </Row>}
            {friend.commonInterests.length > 0 && <View style={{ gap: 6 }}>
              <T type="small" style={{ fontWeight: '800' }}>공통 관심사</T>
              <Row style={{ flexWrap: 'wrap' }}>{friend.commonInterests.map((tag) => <Badge key={tag}>{tag}</Badge>)}</Row>
            </View>}
            {<Button label="전체 프로필 보기" variant="ghost" onPress={() => {
              onClose();
              router.push({ pathname: '/profile/[id]', params: { id: friend.id } });
            }} />}
            {onLightning && <Row style={{ flexWrap: 'wrap' }}>
              <Button label="신고" variant="ghost" compact icon="flag" onPress={() => {
                onClose();
                router.push({ pathname: '/report', params: { userId: friend.id } });
              }} />
              <Button label={confirmBlock ? '차단 확인' : '차단'} variant="ghost" compact busy={block.isPending} onPress={() => {
                if (!confirmBlock) { setConfirmBlock(true); return; }
                block.mutate({ action: 'block', body: { userId: friend.id } }, { onSuccess: onClose });
              }} />
            </Row>}
            {block.error ? <T type="caption">차단을 저장하지 못했어요. 다시 시도해 주세요.</T> : null}
          </> : <T type="small" color={colors.textSecondary}>사진을 눌러 친구 프로필을 살펴보세요.</T>}
        </ScrollView>
        {friend && <>
          {onLightning ? <Button label="번개약속 제안" icon="zap" onPress={() => onLightning(friend)} /> : <Button label={active ? '친구 선택 해제' : '그룹에 초대할 친구로 선택'} icon={active ? 'x' : 'check'}
            disabled={!active && selected.length >= 5} onPress={() => onToggle(friend)} />}

        </>}
      </View>
    </View>
  </Modal>;
}

const styles = StyleSheet.create({
  modal: { flex: 1, justifyContent: 'flex-end', alignItems: 'center' },
  sheet: { width: '100%', maxWidth: 590, maxHeight: '86%', borderWidth: 1, borderTopLeftRadius: 25, borderTopRightRadius: 25, padding: 17, gap: 8 },
  item: { width: 78, alignItems: 'center', justifyContent: 'flex-end', gap: 5, minHeight: 90, borderWidth: 1, borderRadius: 13, padding: 6 },
});
