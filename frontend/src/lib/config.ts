import { Platform } from 'react-native';
import appConfig from '../../app.json';

export const appName = appConfig.expo.name;
export const brandCopy = {
  welcomeTitle: '친구를 만드는 방식은 달라도 괜찮아요.',
  welcomeDescription: '동네에서 함께 만날 친구를 찾아요. 나에게 편한 시작 방식을 골라 주세요.',
};

export const mockBuild = __DEV__ && (process.env.EXPO_PUBLIC_DONGNE_DEV_APP_MODE ?? process.env.EXPO_PUBLIC_APP_MODE) === 'mock';
export const apiUrl = (__DEV__ ? process.env.EXPO_PUBLIC_DONGNE_DEV_SUPABASE_URL : undefined) ?? process.env.EXPO_PUBLIC_SUPABASE_URL ?? '';
export const apiKey = (__DEV__ ? process.env.EXPO_PUBLIC_DONGNE_DEV_SUPABASE_KEY : undefined) ?? process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? '';
const localUrl = /^http:\/\/(localhost|127\.0\.0\.1|10\.0\.2\.2)(:[0-9]+)?$/.test(apiUrl);
export const mockMode = mockBuild && localUrl;
export const configured = Boolean(apiUrl && apiKey && (mockMode || apiUrl.startsWith('https://')));
export const projectId = process.env.EXPO_PUBLIC_EAS_PROJECT_ID;
export const supportsPush = Platform.OS !== 'web' && Boolean(projectId);

export const interests = [
  { id: 'coffee', label: '카페' }, { id: 'walk', label: '산책' }, { id: 'photo', label: '사진' },
  { id: 'run', label: '러닝' }, { id: 'show', label: '전시' }, { id: 'book', label: '독서' },
  { id: 'movie', label: '영화' }, { id: 'food', label: '맛집' }, { id: 'music', label: '음악' }, { id: 'game', label: '보드게임' },
];

export const mockAccounts = [
  '지우', '김서윤', '이준호', '박하린', '최도윤', '윤채원', '한서진', '정현우', '이나은', '신유진',
  '오시우', '민예준', '배수아', '임지호', '백은서', '권이안', '전하윤', '허다인', '홍유나', '송현준',
  '조유민', '나정우', '문지아', '양수현', '성도현', '류민지', '서예린', '최태윤', '정유나', '한여름',
];

export const mockRegions = [
  { region: '마포구', lat: 37.556, lon: 126.920 }, { region: '서대문구', lat: 37.575, lon: 126.937 },
  { region: '용산구', lat: 37.532, lon: 126.990 }, { region: '영등포구', lat: 37.526, lon: 126.896 },
];
