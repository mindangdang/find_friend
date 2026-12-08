import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Badge, Brand, Card, Empty, ErrorText, Heading, Icon, NavRow, Row, Screen, Skeleton, T, useColors } from '@/components/ui';
import { getLocalAiOrigin } from '@/features/ai/config';
import { useApp, useData } from '@/lib/api';
import { useMyPrograms, useProgramCatalog } from './api';
import { experienceHref, memberLabel, money, sessionTime, type Program } from './contract';
import { ActivityField, WishForm } from './ProgramFields';

export function ProgramRow({ program, label }: { program: Program; label?: string }) {
  const colors = useColors();
  return <Card style={styles.program}>
    <Row style={styles.wrap}>
      <Badge icon={program.kind === 'TRIAL' ? 'compass' : 'calendar'}>{program.kind === 'TRIAL' ? '한 번 체험' : '정기 반'}</Badge>
      {program.fixture && <Badge tone="warning">개발용 예시</Badge>}
      <T type="small" color={colors.textSecondary}>{label ?? (program.available ? '신청 가능' : '모집 상태 확인')}</T>
    </Row>
    <NavRow href={experienceHref(program.id)} title={program.title} icon="arrow-right"
      subtitle={program.startsAt ? sessionTime(program.startsAt) + ' · ' + program.region : program.region} />
    <T type="h3">{money(program.price)}</T>
  </Card>;
}

export function MyProgramList() {
  const entries = useMyPrograms();
  return <>
    <Heading title="프로그램 일정" />
    {entries.isPending && <Skeleton />}
    {entries.error && <ErrorText error={entries.error} retry={() => void entries.refetch()} />}
    {entries.data?.length === 0 && <Empty title="신청한 프로그램이 없어요" icon="calendar">
      <NavRow href="/activities" title="체험 프로그램 보기" icon="compass" />
    </Empty>}
    {entries.data?.map((program) => <ProgramRow key={program.id} program={program} label={memberLabel[program.membershipState]} />)}
  </>;
}

export default function ProgramCatalog({ mode = 'public' }: { mode?: 'public' | 'discover' | 'activities' }) {
  const colors = useColors();
  const uid = useApp((state) => state.uid);
  const self = useData('self');
  const catalog = useProgramCatalog();
  const entries = useMyPrograms(mode === 'discover' && Boolean(uid && self.data?.active));
  const [activity, setActivity] = useState('');
  const programs = catalog.data?.filter((program) => !activity || program.activity === activity) ?? [];
  const toReview = entries.data?.filter((program) => ['OFFERED', 'WAITING_TERMS'].includes(program.membershipState)) ?? [];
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
    {toReview.length > 0 && <>
      <Heading title="확인할 후속 활동" />
      {toReview.map((program) => <ProgramRow key={program.id} program={program} label={memberLabel[program.membershipState]} />)}
    </>}
    <Heading title={browseActivities ? '활동' : '참여할 수 있는 체험'} />
    {browseActivities && Boolean(uid) && <ActivityField label="활동으로 좁히기" value={activity} onChange={setActivity} optional />}
    {catalog.isPending && <Skeleton />}
    {catalog.error && <ErrorText error={catalog.error} retry={() => void catalog.refetch()} />}
    {catalog.data && !programs.length && <Empty title="현재 조건에서 모집 중인 체험이 없어요" icon="calendar">
      {!uid && <NavRow href="/onboarding" title="가입하고 희망 활동 남기기" icon="arrow-right" />}
    </Empty>}
    <View style={styles.programs}>
      {programs.map((program) => <View style={styles.tile} key={program.id}><ProgramRow program={program} /></View>)}
    </View>
    {!browse && <Card>
      <Icon name="users" />
      <NavRow href="/meeting-opportunities?mode=people" title="함께하고 싶은 사람 찾기" icon="search" />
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
  program: { flex: 1, gap: 8 },
  wrap: { flexWrap: 'wrap', gap: 8 },
});
