import { Badge, Card, Empty, ErrorText, NavRow, Skeleton, T } from '@/components/ui';
import { activityLabels } from '@/features/meeting-intents/api';
import { dateLabel } from '@/lib/format';
import type { Self } from '@/lib/types';
import { lightningLabels, useLightningList, type Lightning } from './api';

const sections = [
  { key: 'received', title: '받은 번개약속' }, { key: 'sent', title: '보낸 번개약속' },
  { key: 'confirmed', title: '성립한 번개약속' }, { key: 'history', title: '지난 번개약속' },
];

function sectionFor(item: Lightning) {
  if (['EXPIRED', 'CANCELLED', 'COMPLETED'].includes(item.status) || ['EXPIRED', 'DECLINED', 'WITHDRAWN'].includes(item.myStatus ?? '')) return 'history';
  if (item.status === 'CONFIRMED' && (item.host || item.myStatus === 'ACCEPTED')) return 'confirmed';
  return item.host ? 'sent' : 'received';
}

export function LightningList({ me }: { me: Self }) {
  const list = useLightningList(me.id);
  return <>
    {me.socialMode === 'E' && <NavRow href="/lightning-new" title="번개약속 제안" subtitle="만났던 친구에게 초대 보내기" icon="zap" />}
    {list.isPending ? <Skeleton /> : list.error ? <ErrorText error={list.error} retry={() => void list.refetch()} /> :
      !list.data?.length ? <Empty title="번개약속이 아직 없어요" icon="zap" /> : sections.map(({ key, title }) => {
        const entries = list.data.filter((item) => sectionFor(item) === key);
        if (!entries.length) return null;
        return <Card key={key}>
          <T type="h3">{title}</T>
          {entries.map((item) => <Card key={item.id}>
            <Badge icon="zap">{lightningLabels[item.status]}</Badge>
            <NavRow href={{ pathname: '/lightning/[id]', params: { id: item.id } }} title={activityLabels[item.activity]}
              subtitle={`${item.venue} · ${dateLabel(item.startsAt)}`} icon="calendar" />
          </Card>)}
        </Card>;
      })}
  </>;
}
