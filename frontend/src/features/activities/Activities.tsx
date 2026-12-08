import { router } from 'expo-router';
import { Image } from 'expo-image';
import { useState } from 'react';
import { FlatList, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { cafePhoto } from '@/components/photos';
import { Badge, Button, Choice, Empty, ErrorText, Heading, Icon, NavRow, Row, Screen, Skeleton, T, useColors } from '@/components/ui';
import { layout } from '@/design/tokens';
import { activityBudget, sections, useActivities, useExperienceFlags, type Activity, type ActivitySection } from '@/features/activities/api';
import { getLocalAiOrigin } from '@/features/ai/config';
import { useApp } from '@/lib/api';

export default function Activities() {
  const [section, setSection] = useState<ActivitySection>('all');
  const uid = useApp((state) => state.uid);
  const flags = useExperienceFlags();
  const feed = useActivities(section, Boolean(flags.data?.activities));
  const items = [...new Map(feed.data?.pages.flat().map((item) => [item.id, item])).values()];
  const isLoading = flags.isPending || Boolean(flags.data?.activities && feed.isPending);
  const error = flags.error ?? feed.error;
  const header = <View style={styles.header}>
    <Heading title="같이 가볼까요?" subtitle="이번 주에 함께할 행사와 가볍게 시작할 활동을 골라 보세요." />
    <Row style={{ flexWrap: 'wrap', justifyContent: 'space-between' }}>
      <Button label={section === 'saved' ? '전체 놀거리 보기' : '내 위시리스트'} icon="bookmark" compact variant="secondary"
        onPress={() => setSection(section === 'saved' ? 'all' : 'saved')} />
      {Boolean(uid && getLocalAiOrigin()) && <NavRow href="/ai" title="Find Friend AI" icon="message-circle" />}
    </Row>
    <ScrollView horizontal showsHorizontalScrollIndicator={false} accessibilityLabel="놀거리 모아보기" contentContainerStyle={styles.filters}>
      {sections.filter(([id]) => id !== 'saved').map(([id, label]) => <Choice key={id} label={label} active={section === id} onPress={() => setSection(id)} />)}
    </ScrollView>
  </View>;
  return <Screen scroll={false}>
    <FlatList data={items} keyExtractor={(item) => item.id} style={{ flex: 1, width: '100%' }}
      contentContainerStyle={styles.list} ListHeaderComponent={header} initialNumToRender={6}
      renderItem={({ item, index }) => <ActivityTile activity={item} lead={index === 0 && section === 'all'} />}
      ListEmptyComponent={isLoading ? <Skeleton count={2} /> : error ? <ErrorText error={error} retry={() => void (flags.error ? flags.refetch() : feed.refetch())} /> :
        <Empty title={section === 'saved' ? '저장한 놀거리가 없어요' : '지금 이 조건에 맞는 놀거리가 없어요'} icon="compass">
          {section !== 'all' && <Button label="전체 놀거리 보기" variant="secondary" onPress={() => setSection('all')} />}
        </Empty>}
      ListFooterComponent={feed.hasNextPage ? <View><ErrorText error={feed.isFetchNextPageError ? feed.error : null} />
        <Button label="놀거리 더 보기" variant="ghost" busy={feed.isFetchingNextPage} onPress={() => void feed.fetchNextPage()} /></View> : undefined} />
  </Screen>;
}

function ActivityTile({ activity, lead }: { activity: Activity; lead: boolean }) {
  const colors = useColors();
  return <Pressable accessibilityRole="link" accessibilityLabel={activity.title} onPress={() => router.push({ pathname: '/activity/[id]', params: { id: activity.id } })}
    style={({ pressed }) => [styles.tile, { opacity: pressed ? 0.68 : 1, backgroundColor: colors.surface, borderColor: colors.border }]}>
    {lead && activity.image === 'cafe' && <Image source={cafePhoto} style={styles.photo} contentFit="cover" accessible={false} />}
    <View style={styles.copy}>
      <Row style={{ flexWrap: 'wrap' }}>
        <Badge>{activity.kind === 'EVENT' ? '행사' : '활동 레시피'}</Badge>
        {activity.fixture && <Badge icon="info">개발 예시</Badge>}
        {activity.saved && <Icon name="bookmark" size={16} />}
      </Row>
      <Row>
        <View style={{ flex: 1, gap: 5 }}>
          <T type={lead ? 'h2' : 'h3'}>{activity.title}</T>
          {lead && <T color={colors.textSecondary}>{activity.summary}</T>}
          <T type="small" color={colors.textSecondary}>{activity.region} · {activityBudget(activity)} · {activity.duration}분</T>
        </View>
        <Icon name="arrow-up-right" size={19} />
      </Row>
    </View>
  </Pressable>;
}

const styles = StyleSheet.create({
  list: { width: '100%', maxWidth: layout.maxWidth + 160, alignSelf: 'center', paddingHorizontal: layout.gutter,
    paddingTop: 5, paddingBottom: layout.tabsHeight + 48, gap: 12 },
  header: { gap: 14, paddingBottom: 3 }, filters: { gap: 6 },
  tile: { borderWidth: 1, borderRadius: 20, overflow: 'hidden' }, photo: { height: 205, width: '100%' },
  copy: { padding: 16, gap: 8 },
});
