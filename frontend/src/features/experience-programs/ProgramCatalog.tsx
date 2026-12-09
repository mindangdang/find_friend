import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Brand, Card, Choice, Empty, ErrorText, Heading, Icon, NavRow, Row, Screen, Skeleton, T, useColors } from '@/components/ui';
import { useActivityFacts } from '@/features/activity-connections/api';
import { getLocalAiOrigin } from '@/features/ai/config';
import { useIntentCatalog } from '@/features/meeting-intents/api';
import { useApp, useData } from '@/lib/api';
import { useProgramCatalog, useSavedPrograms } from './api';
import { experienceHref, formatLabel, formats } from './contract';
import { programStatus } from './ProgramCard';
import { ActivityList } from './ActivityList';
import { ActivityField } from './ProgramFields';
import { WishForm } from './ActivityDemand';

export default function ProgramCatalog({ mode = 'public' }: { mode?: 'public' | 'activities' }) {
  const colors = useColors();
  const uid = useApp((state) => state.uid);
  const self = useData('self');
  const catalog = useProgramCatalog();
  const { interest } = useLocalSearchParams<{ interest?: string }>();
  const interests = mode === 'activities' && typeof interest === 'string' ? interest.slice(0, 120).split(',').filter(Boolean) : [];
  const interestCatalog = useIntentCatalog(interests.length ? uid ?? undefined : undefined);
  const [activity, setActivity] = useState('');
  const [format, setFormat] = useState<typeof formats[number]>();
  const [beginner, setBeginner] = useState(false);
  const [savedOnly, setSavedOnly] = useState(false);
  const saved = useSavedPrograms(mode === 'activities' && savedOnly && self.data?.active === true);
  const programs = catalog.data?.filter((program) => (!activity || program.activity === activity) && (!format || program.format === format) && (!beginner || program.beginner === true)) ?? [];
  const related = interests.length > 0 ? programs.filter((program) => {
    const details = interestCatalog.data?.activities.find((item) => item.id === program.activity);
    return program.available && interests.some((item) => program.title.includes(item)
      || [details?.label, ...(details?.aliases ?? [])].some((name) => name?.includes(item)));
  }) : programs;
  const facts = useActivityFacts(related.map(({ id }) => id));
  const byId = new Map(facts.data?.map((item) => [item.id, item]));
  const browse = mode === 'public';
  const browseActivities = mode === 'activities';
  return <Screen header={!browse} tabbed={!browse} location={self.data?.region} pageWidth={860}>
    {!browseActivities && <View style={[styles.intro, { backgroundColor: colors.surfaceSubtle, borderColor: colors.border }]}>
      {browse && <Brand />}
      <T type="hero" accessibilityRole="header">같이 해보고 싶었던 일</T>
      <T color={colors.textSecondary}>가까운 곳의 체험을 골라요. 한 번 함께하고, 마음이 맞으면 다음 활동에서 다시 만나요.</T>
      {browse && <NavRow href={uid && self.data?.active ? '/' : '/onboarding'}
        title={uid && self.data?.active ? '내 친구 그룹으로 가기' : '로그인 또는 가입'} icon="arrow-right" />}
    </View>}
    <Heading title={browseActivities ? '활동' : '참여할 수 있는 체험'} />
    {browseActivities && <NavRow href="/my-group" title="친구 그룹의 소규모 활동" icon="users" />}
    {browseActivities && <NavRow href="/discover" title="동네 모임과 프로그램 탐색" icon="compass" />}
    {(browse || browseActivities) && <NavRow href="/discover-search" title="참가비·시간으로 활동 찾기" icon="search" />}
    {browseActivities && self.data?.active && <Row style={styles.wrap}>
      <Choice label="공개 활동" active={!savedOnly} onPress={() => setSavedOnly(false)} />
      <Choice label="저장한 프로그램" active={savedOnly} onPress={() => setSavedOnly(true)} />
    </Row>}
    {browseActivities && savedOnly && self.data?.active ? <>
      {saved.isPending && <Skeleton />}
      <ErrorText error={saved.error} retry={() => void saved.refetch()} />
      {saved.data?.length === 0 && <Empty title="저장한 프로그램이 없어요" icon="bookmark" />}
      {saved.data?.map((item) => <NavRow key={item.id} href={experienceHref(item.id)} title={item.title} icon="bookmark"
        subtitle={[programStatus(item), item.notify ? '새 기수 알림 신청' : null].filter(Boolean).join(' · ')} />)}
    </> : <>
    {interests.length > 0 && <Card>
      <T>공통 관심사 {interests.join(', ')}</T>
      <NavRow href={{ pathname: '/activities', params: { interest: '' } }} title="모든 공개 프로그램 보기" icon="compass" />
    </Card>}
    <Row style={styles.wrap}>
      <Choice label="전체" active={!format} onPress={() => setFormat(undefined)} />
      {formats.filter((entry) => entry !== 'FOLLOWUP').map((entry) => <Choice key={entry} label={formatLabel[entry]}
        active={format === entry} onPress={() => setFormat(entry)} />)}
      <Choice label="입문 활동만" active={beginner} onPress={() => setBeginner(!beginner)} />
    </Row>
    {browseActivities && Boolean(uid) && <ActivityField label="활동으로 좁히기" value={activity} onChange={setActivity} optional />}
    {catalog.isPending && <Skeleton />}
    {catalog.error && <ErrorText error={catalog.error} retry={() => void catalog.refetch()} />}
    {catalog.data && !related.length && !interestCatalog.isFetching && <Empty title="현재 조건에서 모집 중인 체험이 없어요" icon="calendar">
      {!uid && <NavRow href="/onboarding" title="가입하고 희망 활동 남기기" icon="arrow-right" />}
    </Empty>}
    <ActivityList programs={related} facts={byId} active={self.data?.active === true} />
    {!browse && <Card>
      <Icon name="users" />
      <NavRow href="/people" title="함께하고 싶은 사람 찾기" icon="search" />
      <NavRow href="/people-and-activities" title="활동과 스토리에서 사람 만나기" icon="message-circle" />
      {browseActivities && Boolean(getLocalAiOrigin()) && <NavRow href="/ai" title="Find Friend AI" icon="message-circle" />}
      {browseActivities && <NavRow href="/activity-library" title="저장한 놀거리와 기존 활동" icon="bookmark" />}
    </Card>}
    {self.data?.active && Boolean(uid) && <WishForm key={uid} region={self.data.region ?? ''} />}
    </>}
  </Screen>;
}

const styles = StyleSheet.create({
  intro: { padding: 22, gap: 12, borderRadius: 24, borderWidth: 1 },
  wrap: { flexWrap: 'wrap', gap: 8 },
});
