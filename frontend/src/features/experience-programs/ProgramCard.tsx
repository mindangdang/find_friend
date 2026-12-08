import { Image } from 'expo-image';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Icon, useColors, type IconName } from '@/components/ui';
import { cafePhoto } from '@/components/photos';
import { mockMode } from '@/lib/config';
import type { Program } from './contract';

const photos: Record<string, number> = {
  taekwondo: require('@/assets/generated/taekwondo.jpg'),
  'pet-walk': require('@/assets/generated/pet-walk.jpg'),
  'board-games': require('@/assets/generated/board-games.jpg'),
  climbing: require('@/assets/generated/climbing.jpg'),
  'cafe-study': cafePhoto,
};

const activityIcons: Record<string, IconName> = {
  taekwondo: 'activity', climbing: 'triangle', 'pet-walk': 'sun', walk: 'sun',
  'board-games': 'grid', 'cafe-study': 'coffee', 'reading-club': 'book-open', photography: 'camera',
};

export function ProgramPhoto({ activity, fixture, artwork = false, hero = false }: {
  activity: string; fixture?: boolean; artwork?: boolean; hero?: boolean;
}) {
  const colors = useColors();
  const source = (fixture || artwork) && mockMode ? photos[activity] : undefined;
  const [failed, setFailed] = useState<number>();
  return <View style={[styles.frame, hero && styles.hero, { backgroundColor: colors.surfaceSubtle }]}>
    <Icon name={activityIcons[activity] ?? 'compass'} size={hero ? 36 : 30} color={colors.textSecondary} />
    {source !== undefined && failed !== source && <Image source={source} style={StyleSheet.absoluteFill} contentFit="cover" transition={140}
      accessible={false} recyclingKey={activity} priority={hero ? 'high' : 'low'} loading={hero ? 'eager' : 'lazy'} onError={() => setFailed(source)} />}
  </View>;
}

export function programStatus(program: Program) {
  if (program.available) return '신청 가능';
  return { DRAFT: '준비 중', RECRUITING: '추가 모집 없음', CANCELLED: '운영 취소',
    CLOSED: '모집 종료', COMPLETED: '운영 완료' }[program.status];
}

const styles = StyleSheet.create({
  frame: { aspectRatio: 2.6, borderRadius: 10, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  hero: { aspectRatio: 2.3, maxHeight: 260, borderRadius: 16, width: '100%' },
});
