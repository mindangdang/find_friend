import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { command } from './api';
import { projectId } from './config';

const tokenKey = 'dongne-push-device';

export async function enablePush() {
  if (Platform.OS === 'web' || !projectId) throw new Error('푸시 알림을 사용하려면 EAS 프로젝트가 연결된 모바일 빌드가 필요해요.');
  const notifications = await import('expo-notifications');
  if (Platform.OS === 'android') {
    await notifications.setNotificationChannelAsync('default', {
      name: '그룹과 약속', importance: notifications.AndroidImportance.DEFAULT,
    });
  }
  let permissions = await notifications.getPermissionsAsync();
  if (permissions.status !== 'granted') permissions = await notifications.requestPermissionsAsync();
  if (permissions.status !== 'granted') throw new Error('기기 설정에서 알림 권한을 허용해 주세요.');
  const token = (await notifications.getExpoPushTokenAsync({ projectId })).data;
  await command({ action: 'notifications_settings', body: { enabled: true } });
  await command({ action: 'register_push', body: { token } });
  await AsyncStorage.setItem(tokenKey, token);
}

export async function detachPush() {
  if (Platform.OS === 'web') return;
  const token = await AsyncStorage.getItem(tokenKey);
  if (!token) return;
  await command({ action: 'unregister_push', body: { token } });
  await AsyncStorage.removeItem(tokenKey);
}
