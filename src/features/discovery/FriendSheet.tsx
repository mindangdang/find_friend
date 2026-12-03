import { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { Avatar } from '@/components/photos';
import { Badge, Button, IconButton, Row, T, useColors } from '@/components/ui';
import type { Person } from '@/lib/types';

type Props = { friends: Person[]; name: string; selected: Person[]; onToggle: (friend: Person) => void; onClose: () => void };

export function FriendSheet({ friends, name, selected, onToggle, onClose }: Props) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const [visibleFriend, setVisibleFriend] = useState(friends.length === 1 ? friends[0] : undefined);
  const friend = friends.find((item) => item.id === visibleFriend?.id);
  const active = Boolean(friend && selected.some(({ id }) => id === friend.id));
  return <Modal transparent animationType="none" visible onRequestClose={onClose}>
    <View style={styles.modal}>
      <Pressable accessibilityRole="button" accessibilityLabel="친구 정보 닫기" style={[StyleSheet.absoluteFill, { backgroundColor: colors.shadow, opacity: 0.42 }]} onPress={onClose} />
      <View accessibilityViewIsModal style={[styles.sheet, { backgroundColor: colors.surface, borderColor: colors.border, paddingBottom: Math.max(insets.bottom, 16) }]}>
        <Row style={{ justifyContent: 'space-between' }}>
          <T type="h3" accessibilityRole="header">{friend ? '친구 프로필' : name}</T>
          <IconButton label="닫기" name="x" onPress={onClose} />
        </Row>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 12, paddingBottom: 8 }}>
          {friend ? <>
            <Row style={{ alignItems: 'flex-start' }}>
              <Avatar name={friend.nickname} path={friend.photo} size={60} />
              <View style={{ flex: 1, gap: 4 }}>
                <T type="title">{friend.nickname} <T type="body">{friend.age}세</T></T>
                <T color={colors.textSecondary}>{friend.region} · 대중교통 약 {friend.minutes}분</T>
              </View>
            </Row>
            <Row style={{ flexWrap: 'wrap' }}><Badge icon="check-circle">본인·얼굴 인증</Badge><Badge>I 모드</Badge></Row>
            <T>{friend.bio}</T>
            {friend.commonInterests.length > 0 && <View style={{ gap: 6 }}>
              <T type="small" style={{ fontWeight: '800' }}>공통 관심사</T>
              <Row style={{ flexWrap: 'wrap' }}>{friend.commonInterests.map((tag) => <Badge key={tag}>{tag}</Badge>)}</Row>
            </View>}
            <Button label="전체 프로필 보기" variant="ghost" onPress={() => {
              onClose();
              router.push({ pathname: '/profile/[id]', params: { id: friend.id } });
            }} />
          </> : friends.map((item) =>
            <Pressable key={item.id} accessibilityRole="button" accessibilityLabel={`${item.nickname} 살펴보기`}
              onPress={() => setVisibleFriend(item)} style={[styles.item, { borderColor: colors.border }]}>
              <Avatar name={item.nickname} path={item.photo} size={40} />
              <View style={{ flex: 1 }}>
                <T style={{ fontWeight: '700' }}>{item.nickname}</T>
                <T color={colors.textSecondary} type="small">{item.region} · 대중교통 약 {item.minutes}분</T>
              </View>
            </Pressable>)}
        </ScrollView>
        {friend && <>
          <Button label={active ? '친구 선택 해제' : '그룹에 초대할 친구로 선택'} icon={active ? 'x' : 'check'}
            disabled={!active && selected.length >= 5} onPress={() => onToggle(friend)} />
          {friends.length > 1 && <Button label="이 생활권 친구 더 보기" variant="ghost" compact onPress={() => setVisibleFriend(undefined)} />}
        </>}
      </View>
    </View>
  </Modal>;
}

const styles = StyleSheet.create({
  modal: { flex: 1, justifyContent: 'flex-end', alignItems: 'center' },
  sheet: { width: '100%', maxWidth: 590, maxHeight: '86%', borderWidth: 1, borderTopLeftRadius: 25, borderTopRightRadius: 25, padding: 17, gap: 8 },
  item: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 58, borderBottomWidth: StyleSheet.hairlineWidth, paddingVertical: 7 },
});
