import { router } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useInfiniteQuery } from '@tanstack/react-query';
import { InviteCard } from '@/components/invite-card';
import { Avatar } from '@/components/photos';
import { PersonCard } from '@/components/person-card';
import { InviteToggle, ModeOptions } from '@/components/social-mode';
import { Badge, Button, Card, Choice, Empty, ErrorText, Heading, Icon, NavRow, Row, Screen, Skeleton, T, useColors } from '@/components/ui';
import { feedback } from '@/design/theme';
import { layout } from '@/design/tokens';
import { query, queryClient, supabase, useApp, useCommand, useData } from '@/lib/api';
import { brandCopy, interests, mockMode } from '@/lib/config';
import { dateLabel } from '@/lib/format';
import type { Group, Invite, Meeting, Person, Self, SocialMode } from '@/lib/types';

export default function Home() {
  const self = useData<Self>('self');
  const me = self.data;
  if (!me) return <Screen>{self.error ? <ErrorText error={self.error} retry={() => void self.refetch()} /> : <Skeleton />}</Screen>;
  if (!me.socialMode) return <ChooseMode me={me} />;
  return me.socialMode === 'E' ? <Explore me={me} /> : <Inbox me={me} />;
}

function ChooseMode({ me }: { me: Self }) {
  const [mode, setMode] = useState<SocialMode | null>(null);
  const save = useCommand();
  return <Screen location={me.region} pageWidth={580}>
    <Heading title={brandCopy.welcomeTitle} subtitle="지금 더 편한 시작 방식을 골라 주세요. 내 정보에서 언제든 바꿀 수 있어요." />
    <ModeOptions value={mode} onChange={setMode} />
    <Button label="이 방식으로 시작" icon="arrow-right" disabled={!mode} busy={save.isPending}
      onPress={() => save.mutate({ action: 'social_preferences', body: { mode } })} />
    <ErrorText error={save.error} />
    <NavRow href="/groups" title="가입한 그룹 확인" icon="users" />
  </Screen>;
}

function ModeLink({ mode }: { mode: SocialMode }) {
  const colors = useColors();
  return <Pressable accessibilityRole="button" accessibilityLabel={mode + ' 모드 설정'}
    onPress={() => router.push('/settings?section=social')}
    style={({ pressed }) => [styles.mode, { opacity: pressed ? 0.68 : 1 }]}>
    <View><Badge tone="strong">{mode} 모드</Badge></View>
    <T type="caption" color={colors.textSecondary}>{mode === 'E' ? '먼저 다가가기' : '초대 기다리기'}</T>
    <Icon name="chevron-right" size={15} color={colors.textSecondary} />
  </Pressable>;
}

function Explore({ me }: { me: Self }) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const [tag, setTag] = useState<string | null>(null);
  const selected = useApp((state) => state.selected);
  const toggle = useApp((state) => state.toggle);
  const clear = useApp((state) => state.clear);
  const recs = useInfiniteQuery({
    queryKey: [me.id, 'recommendations', tag], initialPageParam: 0,
    queryFn: ({ pageParam }) => query<Person[]>('recommendations', { offset: pageParam, tag }),
    getNextPageParam: (last, _all, previous) => last.length === 24 ? previous + 24 : undefined,
  });
  const refreshAttempt = useRef<string | null>(null);
  useEffect(() => {
    if (mockMode || refreshAttempt.current === me.id) return;
    refreshAttempt.current = me.id;
    void supabase.functions.invoke('transit-refresh').then(({ data }) => {
      if (data?.updated) void queryClient.invalidateQueries({ queryKey: [me.id, 'recommendations'] });
    });
  }, [me.id]);
  const people = useMemo(() => Array.from(new Map(recs.data?.pages.flat().map((person) => [person.id, person])).values()), [recs.data]);
  const dock = selected.length > 0 && <Row style={{ width: '100%', paddingLeft: 7, gap: 3, justifyContent: 'space-between' }}>
    <Pressable accessibilityRole="button" accessibilityLabel="선택한 친구 모두 지우기" onPress={() => { feedback(); clear(); }}
      style={{ flexDirection: 'row', alignItems: 'center', minHeight: 48, flex: 1, gap: 5, paddingRight: 3 }}>
      <View style={{ flexDirection: 'row', paddingLeft: 2 }}>
        {selected.slice(0, 2).map((person, index) => <View key={person.id} style={{ marginLeft: index ? -8 : 0,
          borderRadius: 9, borderWidth: 1, borderColor: colors.surface }}><Avatar name={person.nickname} path={person.photo} size={24} /></View>)}
      </View>
      <View style={{ flex: 1 }}>
        <T type="small" accessibilityLiveRegion="polite" style={{ fontWeight: '800' }}>{selected.length}명 선택</T>
        <T type="caption" color={colors.textSecondary}>{selected.length === 5 ? '최대 5명' : '2~5명 초대'}</T>
      </View>
      <Icon name="x" size={14} color={colors.textSecondary} />
    </Pressable>
    <Button label="그룹 만들기" icon="arrow-right" compact disabled={selected.length < 2} onPress={() => router.push('/create-group')} />
  </Row>;
  return <Screen location={me.region} scroll={false} dock={dock} dockAboveTabs>
    <FlatList data={people} keyExtractor={(person) => person.id} initialNumToRender={7} keyboardShouldPersistTaps="handled"
      style={{ flex: 1, width: '100%' }}
      contentContainerStyle={[styles.list, { paddingBottom: Math.max(insets.bottom, 14) + layout.tabsHeight + (dock ? 110 : 25) }]}
      ListHeaderComponent={<View style={{ gap: 13, paddingBottom: 11 }}>
        <ModeLink mode="E" />
        <Heading title={brandCopy.exploreTitle} subtitle={brandCopy.exploreDescription} />
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
          <Choice label="전체" active={tag === null} onPress={() => setTag(null)} />
          {interests.map((interest) => <Choice key={interest.id} label={interest.label} active={tag === interest.id}
            onPress={() => { feedback(); setTag(interest.id); }} />)}
        </ScrollView>
        {!!people.length && <Row style={{ justifyContent: 'space-between', borderBottomColor: colors.border, borderBottomWidth: 1, paddingBottom: 6 }}>
          <T type="h3" accessibilityRole="header">추천 친구</T>
          <T color={colors.textSecondary} type="caption">대중교통 90분 이내</T>
        </Row>}
      </View>}
      renderItem={({ item }) => {
        const checked = selected.some((person) => person.id === item.id);
        return <PersonCard person={item} selected={checked} blocked={!checked && selected.length >= 5}
          onToggle={(person) => { feedback(); toggle(person); }} />;
      }}
      ListEmptyComponent={recs.isPending ? <Skeleton /> : recs.error ? <ErrorText error={recs.error} retry={() => void recs.refetch()} /> :
        <Empty title="지금 추천할 친구가 없어요" icon="users"><T color={colors.textSecondary}>다른 관심사를 골라 보거나 잠시 후 다시 확인해 주세요.</T></Empty>}
      ListFooterComponent={recs.hasNextPage ? <View style={{ paddingVertical: 12 }}>
        {recs.isFetchNextPageError && <ErrorText error={recs.error} />}
        <Button label="추천 친구 더 보기" icon="chevron-down" variant="ghost" onPress={() => void recs.fetchNextPage()} busy={recs.isFetchingNextPage} />
      </View> : undefined} />
  </Screen>;
}

function Inbox({ me }: { me: Self }) {
  const colors = useColors();
  const invites = useData<Invite[]>('invites', {}, true, 15000);
  const groups = useData<Group[]>('groups');
  const meetings = useData<Meeting[]>('meetings');
  const update = useCommand();
  const upcoming = meetings.data?.find((item) => item.status === 'CONFIRMED' && item.startsAt);
  const joined = groups.data?.find((group) => !['EXPIRED', 'DISBANDED'].includes(group.status));
  return <Screen location={me.region}>
    <View style={{ gap: 7 }}>
      <ModeLink mode="I" />
      <Heading title="받은 그룹 초대" subtitle={invites.data?.length ? `${invites.data.length}개의 초대가 기다리고 있어요.` : undefined} />
    </View>
    {invites.isPending ? <Skeleton count={2} /> : invites.error ? <ErrorText error={invites.error} retry={() => void invites.refetch()} /> :
      invites.data?.length ? invites.data.map((invite) => <InviteCard key={invite.id} invite={invite} />) :
        <Card style={{ minHeight: 155, justifyContent: 'center' }}>
          <Icon name={me.acceptingInvites ? 'mail' : 'pause-circle'} size={26} />
          <T type="h2">{me.acceptingInvites ? '초대받을 준비가 완료되었어요.' : '새 초대를 잠시 쉬고 있어요.'}</T>
          <T color={colors.textSecondary}>{me.acceptingInvites ? '가까운 E 모드 친구들에게 프로필이 보여요.' : '다시 켜면 가까운 E 모드 친구들에게 프로필이 보여요.'}</T>
        </Card>}
    <Card>
      <InviteToggle value={me.acceptingInvites} disabled={update.isPending}
        onChange={(acceptingInvites) => update.mutate({ action: 'social_preferences', body: { acceptingInvites } })} />
      <ErrorText error={update.error} />
      <NavRow href="/settings?section=profile" title="프로필 수정" icon="edit-2" />
      <NavRow href="/settings?section=social" title="직접 친구를 초대하고 싶어요" subtitle="E 모드로 전환할 수 있어요." icon="repeat" />
    </Card>
    <Card>
      <NavRow href={joined ? { pathname: '/group/[id]', params: { id: joined.id } } : '/groups'}
        title="가입한 그룹" subtitle={joined?.name ?? (groups.isPending ? '그룹 확인 중' : groups.error ? '그룹 탭에서 다시 확인해 주세요.' : '가입한 그룹이 여기에 보여요.')} icon="users" />
      <NavRow href={upcoming ? { pathname: '/meeting/[id]', params: { id: upcoming.id } } : '/meetings'}
        title="다가오는 약속" subtitle={upcoming ? `${upcoming.title} · ${dateLabel(upcoming.startsAt)}` :
          meetings.isPending ? '약속 확인 중' : meetings.error ? '약속 탭에서 다시 확인해 주세요.' : '예정된 약속이 없어요.'} icon="calendar" />
    </Card>
  </Screen>;
}

const styles = StyleSheet.create({
  list: { width: '100%', maxWidth: layout.maxWidth, alignSelf: 'center', paddingHorizontal: layout.gutter, paddingTop: 2 },
  mode: { flexDirection: 'row', alignItems: 'center', gap: 7, minHeight: 48, alignSelf: 'flex-start' },
});
