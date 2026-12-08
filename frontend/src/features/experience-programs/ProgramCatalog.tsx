import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Brand, Card, Choice, Empty, ErrorText, Heading, Icon, NavRow, Row, Screen, Skeleton, T, useColors } from '@/components/ui';
import { useActivityFacts } from '@/features/activity-connections/api';
import { getLocalAiOrigin } from '@/features/ai/config';
import { useIntentCatalog } from '@/features/meeting-intents/api';
import { useApp, useData } from '@/lib/api';
import { useProgramCatalog } from './api';
import { formatLabel, formats } from './contract';
import { ProgramRow } from './ProgramCard';
import { ActivityField, WishForm } from './ProgramFields';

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
  const programs = catalog.data?.filter((program) => (!activity || program.activity === activity) && (!format || program.format === format)) ?? [];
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
        title={uid && self.data?.active ? '내 발견으로 가기' : '로그인 또는 가입'} icon="arrow-right" />}
    </View>}
    <Heading title={browseActivities ? '활동' : '참여할 수 있는 체험'} />
    {interests.length > 0 && <Card>
      <T>공통 관심사 {interests.join(', ')}</T>
      <NavRow href={{ pathname: '/activities', params: { interest: '' } }} title="모든 공개 프로그램 보기" icon="compass" />
    </Card>}
    <Row style={styles.wrap}>
      <Choice label="전체" active={!format} onPress={() => setFormat(undefined)} />
      {formats.filter((entry) => entry !== 'FOLLOWUP').map((entry) => <Choice key={entry} label={formatLabel[entry]}
        active={format === entry} onPress={() => setFormat(entry)} />)}
    </Row>
    {browseActivities && Boolean(uid) && <ActivityField label="활동으로 좁히기" value={activity} onChange={setActivity} optional />}
    {catalog.isPending && <Skeleton />}
    {catalog.error && <ErrorText error={catalog.error} retry={() => void catalog.refetch()} />}
    {catalog.data && !related.length && !interestCatalog.isFetching && <Empty title="현재 조건에서 모집 중인 체험이 없어요" icon="calendar">
      {!uid && <NavRow href="/onboarding" title="가입하고 희망 활동 남기기" icon="arrow-right" />}
    </Empty>}
    <View style={styles.programs}>
      {related.map((program) => <View style={styles.tile} key={program.id}><ProgramRow program={program} facts={byId.get(program.id)} /></View>)}
    </View>
    {!browse && <Card>
      <Icon name="users" />
      <NavRow href="/people" title="함께하고 싶은 사람 찾기" icon="search" />
      <NavRow href="/people-and-activities" title="활동과 스토리에서 사람 만나기" icon="message-circle" />
      {browseActivities && Boolean(getLocalAiOrigin()) && <NavRow href="/ai" title="Find Friend AI" icon="message-circle" />}
      {browseActivities && <NavRow href="/activity-library" title="저장한 놀거리와 기존 활동" icon="bookmark" />}
    </Card>}
    {self.data?.active && Boolean(uid) && <WishForm key={uid} region={self.data.region ?? ''} />}
  </Screen>;
}

const styles = StyleSheet.create({
  intro: { padding: 22, gap: 12, borderRadius: 24, borderWidth: 1 },
  programs: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  tile: { flexGrow: 1, flexBasis: 290, minWidth: 0 },
  wrap: { flexWrap: 'wrap', gap: 8 },
});
