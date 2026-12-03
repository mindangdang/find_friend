import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { supabase } from '@/lib/api';
import { mockMode } from '@/lib/config';
import { colors, Icon } from './ui';

const demoPhotos = [
  require('@/assets/generated/person-1.webp'), require('@/assets/generated/person-2.webp'), require('@/assets/generated/person-3.webp'),
  require('@/assets/generated/person-4.webp'), require('@/assets/generated/person-5.webp'), require('@/assets/generated/person-6.webp'),
  require('@/assets/generated/person-7.webp'), require('@/assets/generated/person-8.webp'), require('@/assets/generated/person-9.webp'),
  require('@/assets/generated/person-10.webp'), require('@/assets/generated/person-11.webp'), require('@/assets/generated/person-12.webp'),
  require('@/assets/generated/person-13.webp'), require('@/assets/generated/person-14.webp'), require('@/assets/generated/person-15.webp'),
  require('@/assets/generated/person-16.webp'), require('@/assets/generated/person-17.webp'), require('@/assets/generated/person-18.webp'),
  require('@/assets/generated/person-19.webp'),
];

export function Avatar({ path, size = 68, name }: { path: string | null | undefined; size?: number; name: string }) {
  const [signed, setSigned] = useState<{ path: string; url: string } | null>(null);
  const isFixture = path?.startsWith('fixture:');
  const demo = isFixture && mockMode ? demoPhotos[Number(path?.split(':')[1]) - 1] : null;
  useEffect(() => {
    if (!path || isFixture) return;
    let subscribed = true;
    void supabase.storage.from('profile-photos').createSignedUrl(path, 60).then(({ data }) => {
      if (subscribed && data?.signedUrl) setSigned({ path, url: data.signedUrl });
    });
    return () => { subscribed = false; };
  }, [isFixture, path]);
  const source = demo || (signed?.path === path ? signed?.url : null);
  return <View style={[styles.avatar, { width: size, height: size, borderRadius: size / 3.6 }]}>
    {source ? <Image source={source} style={StyleSheet.absoluteFill} contentFit="cover" accessibilityLabel={name + ' 프로필 사진'} />
      : <Icon name="user" size={Math.min(30, size / 2)} />}
  </View>;
}

export const cafePhoto = require('@/assets/generated/cafe.webp');
const styles = StyleSheet.create({ avatar: { backgroundColor: colors.soft, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' } });
