import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';
import { idSchema } from '@/infrastructure/supabase/contracts';
import { FriendSituations } from '@/features/situations/FriendSituations';
import { peopleHref, usePeople, type Person } from '@/features/people-discovery/api';
import { Avatar } from '@/components/photos';
import { Button, Card, Choice, Empty, ErrorText, Field, Heading, NavRow, Row, Screen, Skeleton, T, useColors } from '@/components/ui';
import { dateLabel } from '@/lib/format';
import { useData } from '@/lib/api';
import { useRelationshipWrite, useVerifiedFriends, type VerifiedFriend } from './api';

type Filter = 'all' | 'met' | 'mutual' | 'saved';
const filters: { id: Filter; label: string }[] = [
  { id: 'all', label: '전체' }, { id: 'met', label: '함께한 사람' },
  { id: 'mutual', label: '서로 관심' }, { id: 'saved', label: '저장한 사람' },
];

export default function FriendsTab() {
  const params = useLocalSearchParams<{ person?: string }>();
  const person = idSchema.safeParse(params.person).data;
  const self = useData('self');
  const friends = useVerifiedFriends();
  const saved = usePeople({ scope: 'saved' });
  const colors = useColors();
  const width = useWindowDimensions().width;
  const [localNews, setLocalNews] = useState(false);
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<string>();
  const byFriend = new Map(friends.data?.map((friend) => [friend.id, friend]));
  const bySaved = new Map(saved.data?.map((entry) => [entry.id, entry]));
  const ids = [...new Set([...byFriend.keys(), ...bySaved.keys()])];
  const text = query.trim().normalize('NFKC').toLocaleLowerCase('ko');
  const entries = ids.flatMap((id) => {
    const friend = byFriend.get(id);
    const entry = bySaved.get(id);
    const nickname = friend?.nickname ?? entry?.nickname ?? '';
    const context = friend?.activities[0] ?? friend?.groups[0]?.name
      ?? (friend ? '최근 만남 · ' + dateLabel(friend.lastMetAt) : entry?.interests[0] ?? '비공개 저장');
    if (person && id !== person) return [];
    if (filter === 'met' && !friend || filter === 'mutual' && !friend?.mutual || filter === 'saved' && !entry) return [];
    if (text && ![nickname, ...friend?.activities ?? [], ...friend?.groups.map(({ name }) => name) ?? []]
      .some((value) => value.normalize('NFKC').toLocaleLowerCase('ko').includes(text))) return [];
    return [{ id, nickname, context, photo: friend?.photo ?? entry?.photo, mutual: friend?.mutual }];
  });
  const detailId = selected ?? person;
  const detailFriend = detailId ? byFriend.get(detailId) : undefined;
  const detailSaved = detailId ? bySaved.get(detailId) : undefined;
  return <Screen back location={self.data?.region}>
    <Heading title="친구" />
    <Field label="이름 또는 함께한 활동" value={query} onChangeText={setQuery} maxLength={80} />
    <Row style={styles.grid}>{filters.map((option) => <Choice key={option.id} label={option.label} active={filter === option.id}
      onPress={() => { setFilter(option.id); setSelected(undefined); }} compact />)}</Row>
    {Boolean(person) && <NavRow href="/connections" title="모든 친구 보기" icon="users" />}
    {friends.isPending && self.data?.active && <Skeleton />}
    <ErrorText error={friends.error ?? saved.error} retry={() => { void friends.refetch(); void saved.refetch(); }} />
    {entries.length > 0 && <View style={styles.grid}>{entries.map((entry) => <Pressable key={entry.id}
      accessibilityRole="button" accessibilityLabel={entry.nickname + ' 관계 보기'}
      accessibilityState={{ expanded: detailId === entry.id }} onPress={() => setSelected(detailId === entry.id ? undefined : entry.id)}
      style={({ pressed }) => [styles.tile, { flexBasis: width >= 660 ? '32%' : '48%', backgroundColor: colors.surface,
        borderColor: detailId === entry.id ? colors.focus : colors.border, opacity: pressed ? 0.75 : 1 }]}>
      <Avatar path={entry.photo} name={entry.nickname} size={width >= 660 ? 145 : 112} fillWidth />
      <T type="h3" numberOfLines={1}>{entry.nickname}</T>
      <T type="caption" numberOfLines={2}>{entry.context}</T>
      {entry.mutual && <T type="caption" color={colors.successForeground}>서로 다시 만나고 싶어 해요</T>}
    </Pressable>)}</View>}
    {Boolean(detailId && (detailFriend || detailSaved)) && <FriendDetails key={detailId} friend={detailFriend} saved={detailSaved} />}
    {!friends.isPending && !friends.error && !entries.length && <Empty
      title={text || filter !== 'all' ? '이 조건에 맞는 사람이 없어요' : '아직 이곳에 표시할 사람이 없어요'} icon="users">
      <NavRow href="/meetings" title="내 활동 확인" icon="calendar" />
    </Empty>}
    <NavRow href={peopleHref('friends')} title="만난 친구 검색" icon="search" />
    <Row style={styles.grid}>
      <NavRow href="/friend-invites?kind=groups" title="받은 그룹 초대" icon="mail" />
      <NavRow href="/groups" title="내 그룹과 Journey" icon="layers" />
      <NavRow href="/experiences" title="함께할 체험 고르기" icon="calendar" />
      <NavRow href="/settings?section=privacy" title="차단 관리" icon="shield" />
    </Row>
    <Button label={localNews ? '동네 소식 접기' : '동네 소식과 지도'} variant="secondary" icon="map" onPress={() => setLocalNews(!localNews)} />
    {localNews && self.data && <Card>
      <NavRow href="/friends" title="가까운 친구 지도 열기" icon="map" />
      <NavRow href="/story" title="스토리 올리기" icon="message-circle" />
      <NavRow href="/people-and-activities" title="활동과 스토리에서 사람 만나기" icon="compass" />
      <FriendSituations me={self.data} />
    </Card>}
  </Screen>;
}

function FriendDetails({ friend, saved }: { friend?: VerifiedFriend; saved?: Person }) {
  const write = useRelationshipWrite();
  if (!friend && !saved) return null;
  const profile = saved ? peopleHref('saved', undefined, saved.id) : peopleHref('friends', undefined, friend?.id);
  return <Card>
    <Heading title={friend?.nickname ?? saved?.nickname ?? ''} />
    {friend && <T type="small">최근 만남 · {dateLabel(friend.lastMetAt)}</T>}
    {friend?.activities.length ? <T type="small">함께한 활동 · {friend.activities.join(' · ')}</T> : null}
    {saved?.age != null && <T>{saved.age}세</T>}
    {Boolean(saved?.interests.length) && <T>{saved?.interests.join(' · ')}</T>}
    {(saved || friend?.canDiscover) && <Button label="공개 프로필 보기" variant="secondary" onPress={() => router.push(profile)} />}
    {friend && <>
      <NavRow href={{ pathname: '/joint-experience', params: { scope: 'friends', peer: friend.id } }}
        title="활동 같이할래요?" icon="compass" />
      <Button label={friend.myInterest ? '내 재만남 의향 지우기' : '나도 다시 만나고 싶어요'} variant="ghost" icon="heart"
        busy={write.isPending} onPress={() => write.mutate({ action: 'interest', body: { peer: friend.id, enabled: !friend.myInterest } })} />
      {friend.mutual && friend.canDiscover && <NavRow
        href={{ pathname: '/meeting-opportunities', params: { person: friend.id } }} title="함께할 약속 찾기" icon="calendar" />}
      {friend.mutual && friend.groups.map((group) => <NavRow key={group.id}
        href={{ pathname: '/lightning-new', params: { groupId: group.id, target: friend.id } }} title={group.name + ' · 번개약속'} icon="zap" />)}
      <ErrorText error={write.error} />
    </>}
  </Card>;
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'stretch', gap: 10 },
  tile: { gap: 5, padding: 6, borderWidth: 1, borderRadius: 14, minWidth: 0 },
});
