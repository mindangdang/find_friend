import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Badge, Busy, Button, Card, Choice, useColors, Empty, ErrorText, Heading, Icon, Row, Screen, Skeleton, T } from '@/components/ui';
import { LightningList } from '@/features/lightning-meetings/LightningList';
import { useData } from '@/lib/api';
import { dateLabel, meetingLabels } from '@/lib/format';
import type { Meeting, Self } from '@/lib/types';

export default function Meetings() {
  const colors = useColors();
  const [history, setHistory] = useState(false);
  const { section } = useLocalSearchParams<{ section?: string }>();
  const lightning = section === 'lightning';
  const result = useData<Meeting[]>('meetings', {}, !lightning, 15000);
  const self = useData<Self>('self');
  const items = result.data?.filter((item) => history === ['VERIFIED','CLOSED','CANCELLED'].includes(item.status)) ?? [];
  return <Screen location={self.data?.region}>
    <Heading title="약속" />
    <Row>
      <Choice label="정규 약속" active={!lightning} onPress={() => router.setParams({ section: 'regular' })} />
      <Choice label="번개약속" icon="zap" active={lightning} onPress={() => router.setParams({ section: 'lightning' })} />
    </Row>
    {lightning ? self.data ? <LightningList me={self.data} /> : self.error ? <ErrorText error={self.error} /> : <Skeleton /> : <>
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
    </>}
  </Screen>;
}
