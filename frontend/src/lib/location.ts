import * as Location from 'expo-location';

export async function ensureLocationAccess() {
  const permission = await Location.requestForegroundPermissionsAsync();
  if (!permission.granted) throw new Error('위치 권한이 필요해요. 기기 설정에서 허용한 뒤 다시 시도해 주세요.');
  if (!await Location.hasServicesEnabledAsync()) throw new Error('위치 서비스가 꺼져 있어요. 기기에서 켜고 다시 시도해 주세요.');
}

export async function captureLocation() {
  // The Expo web adapter forwards browser options and otherwise permits a cached position of any age.
  const options = { accuracy: Location.Accuracy.High, maximumAge: 0, timeout: 20000 };
  const location = await Location.getCurrentPositionAsync(options).catch(() => {
    throw new Error('현재 위치를 확인하지 못했어요. 신호가 잘 잡히는 곳에서 다시 시도해 주세요.');
  });
  return {
    lat: location.coords.latitude, lon: location.coords.longitude,
    accuracy: location.coords.accuracy, measuredAt: new Date(location.timestamp).toISOString(), mocked: location.mocked ?? false,
  };
}

export async function currentLocation() {
  await ensureLocationAccess();
  return captureLocation();
}
