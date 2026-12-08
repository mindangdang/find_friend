import { Image } from 'expo-image';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Badge, Card, Icon, NavRow, Row, T, useColors } from '@/components/ui';
import { cafePhoto } from '@/components/photos';
import type { ActivityFacts } from '@/features/activity-connections/api';
import { mockMode } from '@/lib/config';
import { experienceHref, formatLabel, money, sessionTime, type Program } from './contract';

const photos: Record<string, number> = {
  taekwondo: require('@/assets/generated/taekwondo.jpg'),
  'pet-walk': require('@/assets/generated/pet-walk.jpg'),
  'board-games': require('@/assets/generated/board-games.jpg'),
  climbing: require('@/assets/generated/climbing.jpg'),
  'cafe-study': cafePhoto,
};

export function ProgramPhoto({ activity, fixture }: { activity: string; fixture: boolean }) {
  const colors = useColors();
  const source = fixture && mockMode ? photos[activity] : undefined;
  const [failed, setFailed] = useState<number>();
  if (!source) return null;
  return <View style={{ aspectRatio: 2.25, borderRadius: 12, overflow: 'hidden', alignItems: 'center',
    justifyContent: 'center', backgroundColor: colors.surfaceSubtle }}>
    <Icon name="compass" color={colors.textSecondary} />
    {failed !== source && <Image source={source} style={StyleSheet.absoluteFill} contentFit="cover" transition={180}
      onError={() => setFailed(source)} />}
  </View>;
}

export function programStatus(program: Program) {
  if (program.available) return '신청 가능';
  return { DRAFT: '준비 중', RECRUITING: '추가 모집 없음', CANCELLED: '운영 취소',
    CLOSED: '모집 종료', COMPLETED: '운영 완료' }[program.status];
}

export function ProgramRow({ program, label, facts }: { program: Program; label?: string; facts?: ActivityFacts }) {
  const colors = useColors();
  const start = program.nextStartsAt ?? program.startsAt;
  return <Card style={{ flex: 1, gap: 8 }}>
    <ProgramPhoto activity={program.activity} fixture={program.fixture} />
    <Row style={{ flexWrap: 'wrap', gap: 8 }}>
      <Badge icon={program.kind === 'TRIAL' ? 'compass' : 'calendar'}>{formatLabel[program.format]}</Badge>
      {program.fixture && <Badge tone="warning">개발용 예시</Badge>}
      <T type="small" color={colors.textSecondary}>{label ?? (programStatus(program))}</T>
    </Row>
    <NavRow href={experienceHref(program.id)} title={program.title} icon="arrow-right"
      subtitle={start ? sessionTime(start) + ' · ' + program.region : program.region} />
    <T type="h3">{money(program.price)}</T>
    {Boolean(program.partnerName) && <T type="small" color={colors.textSecondary}>{program.partnerName}</T>}
    {facts && <>
      <T type="small">참가 확정 {facts.confirmed}명 · 최근 30일 참여 {facts.active30}명</T>
      {facts.upcoming.length > 1 && <T type="small">등록된 다음 일정 {facts.upcoming.length}{facts.upcoming.length === 6 ? '+' : ''}회</T>}
      {Boolean(facts.ageDistribution?.length) && <T type="small">공개 연령대 {facts.ageDistribution?.join(' · ')}</T>}
      {(facts.peerMatch || facts.commonMatch) && <Badge>{facts.peerMatch ? '비슷한 나이의 공개 참가자' : '공통 관심사가 있는 공개 참가자'}</Badge>}
    </>}
  </Card>;
}
