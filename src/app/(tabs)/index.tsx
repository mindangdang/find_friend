import { Image } from 'expo-image';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Avatar, cafePhoto } from '@/components/photos';
import { Badge, Busy, Button, Card, Choice, Empty, ErrorText, Icon, Row, Screen, T, colors, useWide } from '@/components/ui';
import { PersonCard } from '@/components/person-card';
import { query, queryClient, supabase, useApp, useData } from '@/lib/api';
import { interests, mockMode } from '@/lib/config';
import { dateLabel } from '@/lib/format';
import type { Invite, Meeting, Person, Self } from '@/lib/types';

export default function Home() {
  const wide = useWide();
  const [tag, setTag] = useState<string | null>(null);
  const uid = useApp((state) => state.uid);
  const selected = useApp((state) => state.selected);
  const toggle = useApp((state) => state.toggle);
  const me = useData<Self>('self');
  const invitations = useData<Invite[]>('invites', {}, true, 15000);
  const meetings = useData<Meeting[]>('meetings');
  const upcoming = meetings.data?.find((item) => item.status === 'CONFIRMED' && item.startsAt);
  const recs = useInfiniteQuery({
    queryKey: [uid, 'recommendations', tag], initialPageParam: 0, enabled: Boolean(uid),
    queryFn: ({ pageParam }) => query<Person[]>('recommendations', { offset: pageParam, tag }),
    getNextPageParam: (last, _all, previous) => last.length === 24 ? previous + 24 : undefined,
  });
  const refreshAttempt = useRef<string | null>(null);
  useEffect(() => {
    if (mockMode || !uid || refreshAttempt.current === uid) return;
    refreshAttempt.current = uid;
    void supabase.functions.invoke('transit-refresh').then(({ data }) => {
      if (data?.updated) void queryClient.invalidateQueries({ queryKey: [uid, 'recommendations'] });
    });
  }, [uid]);
  const people = recs.data?.pages.flat() ?? [];
  const avatarPeople = recs.data?.pages[0].slice(0, 3) ?? [];
  const selectionError = selected.length >= 5;
  return <Screen location={me.data?.region}>
    <Row style={styles.welcome}>
      <View style={{ gap: 3, flex: 1 }}>
        <T type="h3" color={colors.deep}>{me.data?.nickname ? `${me.data.nickname}님, 반가워요!` : '반가워요!'}</T>
        <T type="small" color={colors.muted}>오늘, 가까운 곳에서 새로운 인연을 만나보세요.</T>
      </View>
      {me.data?.photo && <Avatar path={me.data.photo} name={me.data.nickname ?? '내'} size={42} />}
    </Row>
    <View style={[styles.topGrid, wide && styles.wideGrid]}>
      <View style={[styles.hero, wide && styles.wideHero]}>
        <View style={[styles.heroCopy, !wide && styles.mobileHeroCopy]}>
          <Badge icon="map-pin" tone="warm">우리 동네에서</Badge>
          <T type="hero" style={!wide && styles.mobileHeroTitle} color="white">채팅 친구 말고,{ '\n' }진짜 친구.</T>
          <T type="small" color="#e2eee5" style={!wide && { fontSize: 12, lineHeight: 17 }}>취향이 통하는 동네 친구와{ '\n' }가벼운 만남을 시작해요.</T>
        </View>
        <Image source={cafePhoto} contentFit="cover" contentPosition="center" accessibilityLabel="카페에 모여 이야기하는 친구들" style={styles.heroImage} />
      </View>
      <Card style={[styles.agenda, wide && styles.agendaWide]}>
        <Row style={{ justifyContent: 'space-between' }}>
          <Row><View style={styles.agendaIcon}><Icon name="calendar" size={18} /></View><T type="h3">다가오는 약속</T></Row>
          {upcoming && <Badge>확정</Badge>}
        </Row>
        {upcoming ? <View style={{ gap: 5 }}>
          <T type="h3" color={colors.deep}>{upcoming.title}</T>
          <Row><Icon name="clock" size={14} /><T type="caption" color={colors.muted}>{dateLabel(upcoming.startsAt)}</T></Row>
          <Row><Icon name="map-pin" size={14} /><T type="caption" color={colors.muted} numberOfLines={1}>{upcoming.place}</T></Row>
        </View> : <T color={colors.muted}>확정된 약속이 생기면 여기에 보여요.</T>}
        <Button label={upcoming ? '약속 자세히 보기' : '약속 확인하기'} icon="arrow-right" variant="ghost" compact
          onPress={() => upcoming ? router.push({ pathname: '/meeting/[id]', params: { id: upcoming.id } }) : router.push('/meetings')} />
      </Card>
    </View>
    <View style={{ gap: 12 }}>
      <Row style={styles.sectionHeading}>
        <View style={{ gap: 3, flex: 1 }}>
          <T type="title" accessibilityRole="header">이웃 친구 추천</T>
          <T type="small" color={colors.muted}>가까운 거리와 비슷한 관심사를 기준으로 추천해요.</T>
        </View>
        <Button label={invitations.data?.length ? `받은 초대 ${invitations.data.length}` : '받은 초대'} icon="inbox" variant="ghost" compact
          onPress={() => router.push('/groups?view=invites')} />
      </Row>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 7 }}>
        <Choice icon="grid" label="전체" active={tag === null} onPress={() => setTag(null)} />
        {interests.map((item) => <Choice key={item.id} label={item.label} active={tag === item.id} onPress={() => setTag(item.id)} />)}
      </ScrollView>
      {selected.length > 0 && <Card style={styles.selection}>
        <Row style={{ flex: 1, flexWrap: 'wrap' }}>
          <Icon name="users" /><T type="small" color={colors.deep}>친구 {selected.length}명 선택 · {selectionError ? '최대 5명' : '2명부터 초대'}</T>
        </Row>
        <Button label="그룹 만들기" icon="arrow-right" compact disabled={selected.length < 2} onPress={() => router.push('/create-group')} />
      </Card>}
      {recs.isPending ? <Busy /> : recs.error ? <ErrorText error={recs.error} retry={() => void recs.refetch()} /> : !people.length ?
        <Empty title="지금 추천할 친구가 없어요" icon="users"><T color={colors.muted}>다른 관심사를 선택하거나 잠시 후 다시 확인해 보세요.</T></Empty> :
        <View style={styles.people}>
          {people.map((person) => <View key={person.id} style={{ width: wide ? '32.1%' : '100%' }}>
            <PersonCard person={person} selected={selected.includes(person.id)} onToggle={() => toggle(person.id)} />
          </View>)}
        </View>}
      {recs.hasNextPage && <Button label="추천 더 보기" variant="ghost" onPress={() => void recs.fetchNextPage()} busy={recs.isFetchingNextPage} />}
    </View>
    <View style={styles.footer}>
      <Row style={{ gap: -5 }}>{avatarPeople.map((person) => <Avatar key={person.id} path={person.photo} name={person.nickname} size={28} />)}</Row>
      <T type="caption" color={colors.muted}>첫 만남은 가까운 공개 장소에서 시작해 보세요.</T>
    </View>
  </Screen>;
}

const styles = StyleSheet.create({
  welcome: { justifyContent: 'space-between' },
  topGrid: { gap: 12 },
  wideGrid: { flexDirection: 'row', alignItems: 'stretch', gap: 15 },
  hero: { borderRadius: 22, overflow: 'hidden', backgroundColor: '#15583f', minHeight: 195, flexDirection: 'row' },
  wideHero: { flex: 2.25, minHeight: 251 },
  heroCopy: { flex: 1, paddingHorizontal: 27, paddingVertical: 22, justifyContent: 'center', gap: 8 },
  mobileHeroCopy: { flex: 1.22, padding: 16 },
  mobileHeroTitle: { fontSize: 25, lineHeight: 33, letterSpacing: -1 },
  heroImage: { flex: 1.05, minWidth: 0 },
  agenda: { minWidth: 0, justifyContent: 'space-between', gap: 13 },
  agendaWide: { flex: 1 },
  agendaIcon: { width: 35, height: 35, borderRadius: 10, backgroundColor: colors.soft, alignItems: 'center', justifyContent: 'center' },
  sectionHeading: { justifyContent: 'space-between', flexWrap: 'wrap', gap: 11, marginTop: 2 },
  people: { flexDirection: 'row', flexWrap: 'wrap', gap: 11 },
  selection: { flexDirection: 'row', gap: 10, justifyContent: 'space-between', alignItems: 'center', backgroundColor: colors.soft },
  footer: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 11, paddingHorizontal: 8 },
});
