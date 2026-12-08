import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button, Card, ErrorText, Heading, NavRow, Row, Screen, Skeleton, T, useColors } from '@/components/ui';
import { useMyPrograms, useProgramCatalog } from '@/features/experience-programs/api';
import { experienceHref, memberLabel } from '@/features/experience-programs/contract';
import { ProgramRow } from '@/features/experience-programs/ProgramCard';
import { FriendSituations } from '@/features/situations/FriendSituations';
import { useApp, useData } from '@/lib/api';
import { rankLocalPrograms, situations } from './search';

export default function DiscoverHome() {
  const colors = useColors();
  const self = useData('self');
  const uid = useApp((state) => state.uid);
  const catalog = useProgramCatalog();
  const entries = useMyPrograms(Boolean(uid && self.data?.active));
  const [localNews, setLocalNews] = useState(false);
  const region = self.data?.region ?? '';
  const programs = rankLocalPrograms(catalog.data ?? [], region, self.data?.interests).slice(0, 3);
  const followup = entries.data?.find((program) => ['OFFERED', 'WAITING_TERMS'].includes(program.membershipState));

  return <Screen location={region} pageWidth={860}>
    <View style={[styles.intro, { backgroundColor: colors.surfaceSubtle, borderColor: colors.border }]}>
      <T type="hero" accessibilityRole="header" style={styles.title}>오늘은 뭐 하고 싶어요?</T>
      <NavRow href="/discover-search" title="사람·활동 통합 검색" subtitle="강아지 산책, 성인 태권도, 닉네임" icon="search" />
    </View>
    <Heading title="상황에서 시작하기" />
    <View style={styles.shortcuts}>
      {situations.map(({ label, q, icon }) => <View key={label} style={styles.shortcut}>
        <NavRow href={{ pathname: '/discover-search', params: { q } }} title={label} icon={icon} />
      </View>)}
    </View>
    <Heading title="지금 참여할 수 있는 활동" />
    {catalog.isPending && <Skeleton />}
    <ErrorText error={catalog.error} retry={() => void catalog.refetch()} />
    {catalog.data && programs.length === 0 && <T>신청 가능한 일정이 없어요. 하고 싶은 활동을 남겨 보세요.</T>}
    <Row style={styles.wrap}>
      {programs.map((program) => <View key={program.id} style={styles.tile}><ProgramRow program={program} /></View>)}
    </Row>
    <NavRow href="/activities" title="모든 활동 보기" icon="compass" />
    <Card>
      <NavRow href="/people" title="사람 찾기" subtitle="함께할 사람부터 고르기" icon="users" />
      <NavRow href="/connections" title="친구와 함께할 활동" icon="repeat" />
    </Card>
    {followup && <Card>
      <Heading title="확인할 후속 활동" />
      <NavRow href={experienceHref(followup.id)} title={followup.title} subtitle={memberLabel[followup.membershipState]} icon="calendar" />
    </Card>}
    <Button label={localNews ? '동네 소식 접기' : '동네 소식과 지도'} variant="ghost" icon="map" onPress={() => setLocalNews(!localNews)} />
    {localNews && self.data && <Card>
      <FriendSituations me={self.data} />
      <NavRow href="/friends" title="가까운 친구 지도 열기" icon="map" />
      <NavRow href="/story" title="스토리 올리기" icon="message-circle" />
      <NavRow href="/people-and-activities" title="활동과 스토리에서 사람 만나기" icon="compass" />
    </Card>}
  </Screen>;
}

const styles = StyleSheet.create({
  intro: { gap: 13, padding: 18, borderWidth: 1, borderRadius: 22 },
  title: { fontSize: 28, lineHeight: 36, letterSpacing: -1 },
  shortcuts: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  shortcut: { flexBasis: '46%', flexGrow: 1 },
  wrap: { flexWrap: 'wrap', gap: 12 },
  tile: { flexBasis: 228, flexGrow: 1, minWidth: 0 },
});
