import { Platform } from 'react-native';
import { Empty, ErrorText, Screen, Skeleton } from '@/components/ui';
import { accessSchema, useContentOperation } from '@/features/content-operations/api';
import { ContentDesk } from '@/features/content-operations/ContentDesk';

export default function ContentAdmin() {
  const access = useContentOperation('access', accessSchema, Platform.OS === 'web');
  return Platform.OS !== 'web' ? <Screen back><Empty title="웹에서 운영 화면을 열어 주세요" /></Screen> :
    access.error ? <Screen back><ErrorText error={access.error} retry={() => void access.refetch()} /></Screen> :
    access.isPending ? <Screen back><Skeleton /></Screen> :
    access.data.allowed ? <ContentDesk superAdmin={access.data.super} /> :
      <Screen back><Empty title="콘텐츠 운영 권한이 필요해요" icon="lock" /></Screen>;
}
