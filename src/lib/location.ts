import * as Location from 'expo-location';

export async function currentLocation() {
  const permission = await Location.requestForegroundPermissionsAsync();
  if (!permission.granted) throw new Error('위치 권한이 필요해요. 기기 설정에서 허용한 뒤 다시 시도해 주세요.');
  const location = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
  return {
    lat: location.coords.latitude, lon: location.coords.longitude,
    accuracy: location.coords.accuracy, measuredAt: new Date(location.timestamp).toISOString(), mocked: location.mocked ?? false,
  };
}
