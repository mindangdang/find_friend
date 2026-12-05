import { Badge, Card, NavRow, Row } from '@/components/ui';
import { activityLabels } from '@/features/meeting-intents/api';
import { dateLabel } from '@/lib/format';
import { invitationLabels, lightningLabels, type Lightning } from './api';

export const pendingLightning = (item: Lightning) => item.status === 'PENDING' && item.myStatus === 'INVITED';

export function lightningSection(item: Lightning) {
  if (['EXPIRED', 'CANCELLED', 'COMPLETED'].includes(item.status) || ['EXPIRED', 'DECLINED', 'WITHDRAWN'].includes(item.myStatus ?? '')) return 'history';
  if (item.status === 'CONFIRMED' && (item.host || item.myStatus === 'ACCEPTED')) return 'confirmed';
  return pendingLightning(item) ? 'received' : 'waiting';
}

export function LightningRow({ item }: { item: Lightning }) {
  return <Card>
    <Row style={{ flexWrap: 'wrap' }}>
      <Badge icon="zap">{lightningLabels[item.status]}</Badge>
      {item.status === 'PENDING' && item.myStatus === 'ACCEPTED' && <Badge>{invitationLabels.ACCEPTED}</Badge>}
    </Row>
    <NavRow href={{ pathname: '/lightning/[id]', params: { id: item.id } }} title={activityLabels[item.activity]}
      subtitle={[item.venue, dateLabel(item.startsAt)].join(' · ')} icon="calendar" />
  </Card>;
}
