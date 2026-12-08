import { Image } from 'expo-image';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Badge, Card, Icon, NavRow, Row, T, useColors } from '@/components/ui';
import { cafePhoto } from '@/components/photos';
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

export function ProgramRow({ program, label }: { program: Program; label?: string }) {
  const colors = useColors();
  const start = program.nextStartsAt ?? program.startsAt;
  return <Card style={{ flex: 1, gap: 8 }}>
    <Row style={{ flexWrap: 'wrap', gap: 8 }}>
      <Badge icon={program.kind === 'TRIAL' ? 'compass' : 'calendar'}>{formatLabel[program.format]}</Badge>
      {program.fixture && <Badge tone="warning">개발용 예시</Badge>}
      <T type="small" color={colors.textSecondary}>{label ?? (programStatus(program))}</T>
    </Row>
    <NavRow href={experienceHref(program.id)} title={program.title} icon="arrow-right"
      subtitle={start ? sessionTime(start) + ' · ' + program.region : program.region} />
    <T type="h3">{money(program.price)}</T>
    {Boolean(program.partnerName) && <T type="small" color={colors.textSecondary}>{program.partnerName}</T>}
    <ProgramPhoto activity={program.activity} fixture={program.fixture} />
  </Card>;
}
