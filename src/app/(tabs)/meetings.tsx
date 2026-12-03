import { router } from 'expo-router';
import { useState } from 'react';
import { Badge, Busy, Button, Card, Choice, useColors, Empty, ErrorText, Heading, Icon, Row, Screen, T } from '@/components/ui';
import { useData } from '@/lib/api';
import { dateLabel, meetingLabels } from '@/lib/format';
import type { Meeting, Self } from '@/lib/types';

export default function Meetings() {
  const colors = useColors();
  const [history, setHistory] = useState(false);
  const result = useData<Meeting[]>('meetings', {}, true, 15000);
  const self = useData<Self>('self');
  const items = result.data?.filter((item) => history === ['VERIFIED','CLOSED','CANCELLED'].includes(item.status)) ?? [];
  return <Screen location={self.data?.region}>
    <Heading title="약속" subtitle="일정을 고르고, 공개 장소에서 만나요." />
    <Row>
      <Choice label="다가오는 약속" icon="calendar" active={!history} onPress={() => setHistory(false)} />
      <Choice label="지난 약속" icon="clock" active={history} onPress={() => setHistory(true)} />
    </Row>
    {result.isPending ? <Busy /> : result.error ? <ErrorText error={result.error} retry={() => void result.refetch()} /> : !items.length ?
      <Empty title={history ? '지난 약속이 없어요' : '다가오는 약속이 없어요'} icon="calendar">
        {!history && <Button label="내 그룹 보기" variant="secondary" onPress={() => router.push('/groups')} />}
      </Empty> : items.map((item) => <Card key={item.id}>
        <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <Badge tone={item.status === 'VOTING' ? 'attention' : 'strong'} icon="calendar">{meetingLabels[item.status]}</Badge>
          <T type="caption" color={colors.textSecondary}>{item.groupName}</T>
        </Row>
        <T type="h3">{item.title}</T>
        <Row><Icon name="clock" size={15} /><T color={colors.textSecondary}>{dateLabel(item.startsAt)}</T></Row>
        <Row><Icon name="map-pin" size={15} /><T color={colors.textSecondary}>{item.place}</T></Row>
        <Button label={item.status === 'VOTING' ? '일정 후보 보기' : '약속 세부 정보'} icon="arrow-right" variant="ghost" onPress={() => router.push({ pathname: '/meeting/[id]', params: { id: item.id } })} />
      </Card>)}
  </Screen>;
}
