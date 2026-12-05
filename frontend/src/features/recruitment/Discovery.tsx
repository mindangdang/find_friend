import { router, useLocalSearchParams } from 'expo-router';
import { Badge, Button, Card, Empty, ErrorText, Heading, NavRow, Row, Screen, Skeleton, T, useColors } from '@/components/ui';
import { useApp, useData } from '@/lib/api';
import { frequencyLabels } from '@/features/meeting-intents/contract';
import { useIntentCatalog } from '@/features/meeting-intents/api';
import { useRecruitmentList } from './api';
import { routeCriteria, type RecruitmentCard } from './contract';

export function GroupPreview({ item }: { item: RecruitmentCard }) {
  const colors = useColors();
  return <>
    <Row style={{ flexWrap: 'wrap' }}>
      <Badge tone="strong">모집 중</Badge>
      <Badge icon={item.hasMet ? 'check-circle' : 'calendar'}>{item.hasMet ? '만난 적 있는 그룹' : '첫 만남 준비 중'}</Badge>
    </Row>
    <T type="small">{item.activityLabels.join(' · ') || item.activityTitle || '함께 활동을 정하는 그룹'}</T>
    <T type="small" color={colors.textSecondary}>{[
      item.area, item.frequency && frequencyLabels[item.frequency], item.ageRange,
      '현재 ' + item.memberCount + '명 · ' + item.slots + '명 모집',
    ].filter(Boolean).join(' · ')}</T>
  </>;
}

export default function Discovery() {
  const { criteria: param, searchId } = useLocalSearchParams<{ criteria?: string; searchId?: string }>();
  const draft = useApp((state) => searchId ? state.searches[searchId] : undefined);
  const criteria = draft ?? routeCriteria(param);
  const uid = useApp((state) => state.uid);
  const self = useData('self');
  const catalog = useIntentCatalog(uid ?? undefined);
  const list = useRecruitmentList(criteria, Boolean(self.data?.socialMode));
  const groups = list.data?.pages.flatMap((page) => page.groups) ?? [];
  const found = [...new Map(groups.map((group) => [group.id, group])).values()];
  const checking = list.data?.pages.some((page) => page.checking);
  const activityNames = criteria?.activities.map((activity) => 'label' in activity ? activity.label :
    catalog.data?.activities.find(({ id }) => id === activity.id)?.label ?? '').filter(Boolean);
  return <Screen back pageWidth={720}>
    <Heading title="모집 중인 그룹" subtitle={activityNames?.length ? activityNames.join(criteria?.combination === 'all' ? ' · ' : ' / ') : '함께하고 싶은 동네 그룹을 찾아보세요.'} />
    {criteria && self.data?.socialMode === 'I' && <Button label="이 활동을 만남 의사로 등록" compact variant="secondary"
      onPress={() => {
        useApp.setState({ intentDraft: criteria });
        router.push({ pathname: '/meeting-intent', params: { fromSearch: 'yes' } });
      }} />}
    {self.isPending ? <Skeleton /> : self.error ? <ErrorText error={self.error} retry={() => void self.refetch()} /> :
      !self.data?.socialMode ? <Empty title="시작할 모드를 선택해 주세요" icon="users">
        <NavRow href="/settings?section=social" title="내 모드 설정" icon="settings" />
      </Empty> : <>
        {list.isPending ? <Skeleton /> : list.isError && !list.data ?
          <ErrorText error={list.error} retry={() => void list.refetch()} /> : <>
            {checking && <Card accessibilityLiveRegion="polite"><T type="small">일부 그룹과의 이동시간을 확인하고 있어요.</T>
              <Button label="이동시간 다시 확인" variant="secondary" compact busy={list.isRefetching} onPress={() => void list.refetch()} /></Card>}
            {found.map((group) => <Card key={group.id}>
              <T type="h3" accessibilityRole="header">{group.name}</T>
              <GroupPreview item={group} />
              {group.meetingCount > 0 && <T type="small">확인된 그룹 만남 {group.meetingCount}회</T>}
              {Boolean(group.description) && <T type="small" numberOfLines={2}>{group.description}</T>}
              {group.reasons[0] ? <T type="small">{group.reasons[0]}</T> : null}
              <NavRow push href={{ pathname: '/group-recruitment/[id]', params: { id: group.id, criteria: param, searchId } }}
                title={group.name + ' 살펴보기'} icon="arrow-right" />
            </Card>)}
            {!found.length && !checking && !list.hasNextPage && <Empty title={criteria ? '이 활동에 맞는 모집 그룹이 없어요' : '지금 참여할 수 있는 그룹이 없어요'} icon="users">
              {criteria ? <NavRow href="/group-discovery" title="모든 모집 그룹 보기" icon="users" /> :
                <NavRow href="/meeting-intent" title="하고 싶은 활동 등록하기" icon="calendar" />}
            </Empty>}
            {list.hasNextPage && <Button label="그룹 더 보기" variant="secondary" busy={list.isFetchingNextPage}
              onPress={() => void list.fetchNextPage()} />}
            <ErrorText error={list.isFetchNextPageError ? list.error : null} />
          </>}
      </>}
  </Screen>;
}
