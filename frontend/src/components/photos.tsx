import { Image } from 'expo-image';
import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import { supabase, useApp } from '@/lib/api';
import { mockMode } from '@/lib/config';
import { Icon, useColors } from './ui';

const demoPhotos = [
  require('@/assets/generated/person-1.webp'), require('@/assets/generated/person-2.webp'), require('@/assets/generated/person-3.webp'),
  require('@/assets/generated/person-4.webp'), require('@/assets/generated/person-5.webp'), require('@/assets/generated/person-6.webp'),
  require('@/assets/generated/person-7.webp'), require('@/assets/generated/person-8.webp'), require('@/assets/generated/person-9.webp'),
  require('@/assets/generated/person-10.webp'), require('@/assets/generated/person-11.webp'), require('@/assets/generated/person-12.webp'),
  require('@/assets/generated/person-13.webp'), require('@/assets/generated/person-14.webp'), require('@/assets/generated/person-15.webp'),
  require('@/assets/generated/person-16.webp'), require('@/assets/generated/person-17.webp'), require('@/assets/generated/person-18.webp'),
  require('@/assets/generated/person-19.webp'),
];

export function Avatar({ path, size = 68, name, fillWidth = false, revision = 0, onLoad, onError }: {
  path: string | null | undefined; size?: number; name: string; fillWidth?: boolean; revision?: number;
  onLoad?: () => void; onError?: () => void;
}) {
  const colors = useColors();
  const uid = useApp((state) => state.uid);
  const isFixture = path?.startsWith('fixture:');
  const demo = isFixture && mockMode ? demoPhotos[Number(path?.split(':')[1]) - 1] : null;
  const signed = useQuery({
    queryKey: [uid, 'photo', path, revision],
    enabled: Boolean(uid && path && !isFixture),
    staleTime: 45000,
    queryFn: async () => {
      const { data } = await supabase.storage.from('profile-photos').createSignedUrl(path!, 60);
      return data?.signedUrl ?? null;
    },
  });
  const source = demo ?? signed.data;
  useEffect(() => {
    if (path && !source && (isFixture || signed.isSuccess || signed.isError)) onError?.();
  }, [path, source, isFixture, signed.isSuccess, signed.isError, onError]);
  return <View style={[styles.avatar, { width: fillWidth ? '100%' : size, height: size, borderRadius: fillWidth ? 12 : size / 4, backgroundColor: colors.surfaceSubtle }]}>
    {source ? <Image source={source} style={StyleSheet.absoluteFill} contentFit="cover" cachePolicy={demo ? 'memory-disk' : 'none'}
      recyclingKey={demo ? path ?? undefined : signed.data ?? undefined} onLoad={onLoad} onError={onError}
      accessible accessibilityLabel={name + ' 프로필 사진'} />
      : <Icon name="user" size={Math.min(30, size / 2)} />}
  </View>;
}

export const cafePhoto = require('@/assets/generated/cafe.webp');
const styles = StyleSheet.create({ avatar: { overflow: 'hidden', alignItems: 'center', justifyContent: 'center', flexShrink: 0 } });
