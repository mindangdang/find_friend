import { Platform } from 'react-native';
import appConfig from '../../app.json';

export const appName = appConfig.expo.name;
export const brandCopy = {
  welcomeTitle: '친구를 만드는 방식은 달라도 괜찮아요.',
  welcomeDescription: '동네에서 함께 만날 친구를 찾아요. 나에게 편한 시작 방식을 골라 주세요.',
};

export const deploymentEnvironment = process.env.EXPO_PUBLIC_DEPLOYMENT_ENV ?? (__DEV__ ? 'local' : 'production');
function httpsOrigin(value: string | undefined) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.origin === value ? value : null;
  } catch { return null; }
}
export const pilotOrigin = httpsOrigin(process.env.EXPO_PUBLIC_PILOT_ORIGIN);

export const mockBuild = __DEV__ && deploymentEnvironment === 'local' && (process.env.EXPO_PUBLIC_DONGNE_DEV_APP_MODE ?? process.env.EXPO_PUBLIC_APP_MODE) === 'mock';
export const apiUrl = (__DEV__ && deploymentEnvironment === 'local' ? process.env.EXPO_PUBLIC_DONGNE_DEV_SUPABASE_URL : undefined) ?? process.env.EXPO_PUBLIC_SUPABASE_URL ?? '';
export const apiKey = (__DEV__ && deploymentEnvironment === 'local' ? process.env.EXPO_PUBLIC_DONGNE_DEV_SUPABASE_KEY : undefined) ?? process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? '';
const localUrl = /^http:\/\/(localhost|127\.0\.0\.1|10\.0\.2\.2)(:[0-9]+)?$/.test(apiUrl);
export const mockMode = mockBuild && localUrl;
export const interactiveDemo = mockMode && process.env.EXPO_PUBLIC_DONGNE_INTERACTIVE_DEMO === '1';
export const configured = Boolean(apiUrl && apiKey && (mockMode || apiUrl.startsWith('https://')));
export const projectId = process.env.EXPO_PUBLIC_EAS_PROJECT_ID;
export const supportsPush = Platform.OS !== 'web' && Boolean(projectId);

export const interests = [
  { id: 'coffee', label: '카페' }, { id: 'walk', label: '산책' }, { id: 'photo', label: '사진' },
  { id: 'run', label: '러닝' }, { id: 'show', label: '전시' }, { id: 'book', label: '독서' },
  { id: 'movie', label: '영화' }, { id: 'food', label: '맛집' }, { id: 'music', label: '음악' }, { id: 'game', label: '보드게임' },
];

export const mockAccounts = [
  { slot: 1, name: '지우' },
  { slot: 2, name: '김서윤' },
  { slot: 3, name: '이준호' },
  { slot: 4, name: '박하린' },
  { slot: 30, name: '한여름' },
];

export const mockRegions = [
  { region: '마포구', lat: 37.556, lon: 126.920 }, { region: '서대문구', lat: 37.575, lon: 126.937 },
  { region: '용산구', lat: 37.532, lon: 126.990 }, { region: '영등포구', lat: 37.526, lon: 126.896 },
];

export const interactiveAccounts = [
  { slot: 5, name: '윤하늘', role: '대학생 · 카공과 첫 친구' },
  { slot: 6, name: '정다은', role: '사회초년생 · 태권도와 후속 반' },
  { slot: 7, name: '문여울', role: '반려견 보호자 · 받은 산책 제안' },
  { slot: 8, name: '최윤재', role: '취업준비생 · 카공과 1:1 제안' },
  { slot: 9, name: '한슬기', role: '클라이밍 · 독립 참여' },
  { slot: 10, name: '강이안', role: '보드게임 · 공개 모임 회원' },
  { slot: 11, name: '배소민', role: '보드게임 · 가입 전 사람 탐색' },
  { slot: 12, name: '오지훈', role: '태권도 정기 회원 · 재만남' },
  { slot: 13, name: '송가온', role: '광진구 · 희망 활동 등록' },
  { slot: 14, name: '이도현', role: '태권도 운영자 · 수납과 참석' },
  { slot: 15, name: '김모은', role: '보드게임 운영자 · 참가 승인' },
  { slot: 16, name: '전수아', role: '클라이밍 · 소그룹만 허용' },
  { slot: 17, name: '유하람', role: '산책 · 보낸 제안과 차단' },
  { slot: 18, name: '도해원', role: '도예 · 기존 친구와만 활동' },
  { slot: 19, name: '박서빈', role: '전시 · 승인 대기 운영자' },
  { slot: 20, name: '신민재', role: '테니스 운영자 · 희망 활동과 개설' },
  { slot: 30, name: '한여름', role: '플랫폼 관리자 · 심사와 사업 기록' },
];
