import { Badge, Card, NavRow, Row, T, useColors } from '@/components/ui';
import { dateLabel } from '@/lib/format';
import { type Proposal, statusLabels } from './api';

export function ProposalRow({ item }: { item: Proposal }) {
  const colors = useColors();
  return <Card>
    <Row style={{ flexWrap: 'wrap' }}><Badge icon="calendar">{statusLabels[item.status]}</Badge>
      {item.direct && <Badge icon="users">1:1 약속</Badge>}
      {item.myStatus === 'INVITED' && item.status === 'PROPOSED' && <Badge tone="strong">받은 제안</Badge>}</Row>
    <T type="h3">{item.activityLabel}{item.peerName ? ' · ' + item.peerName : ''}</T>
    <T color={colors.textSecondary}>{dateLabel(item.startsAt)} · {item.venue ?? item.area}</T>
    <T type="small">{item.joined}/{item.maxPeople}명 · 1인 예상 {item.budget.toLocaleString('ko-KR')}원</T>
    <NavRow title={item.activityLabel + ' 약속 보기'} icon="arrow-right"
      href={{ pathname: '/meeting-proposal/[id]', params: { id: item.id } }} />
  </Card>;
}
