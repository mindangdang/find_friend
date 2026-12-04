import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Badge, Button, Card, Empty, ErrorText, Heading, Icon, Row, Screen, Skeleton, T, useColors } from '@/components/ui';
import { activityLabels } from '@/features/meeting-intents/api';
import { useData } from '@/lib/api';
import { dateLabel, won } from '@/lib/format';
import type { Self } from '@/lib/types';
import { invitationLabels, lightningLabels, useLightningDetail, useLightningWrite, type Lightning, type LightningAction } from './api';
import { LightningForm } from './LightningForm';

function Detail({ item, me }: { item: Lightning; me: Self }) {
  const colors = useColors();
  const [editing, setEditing] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const write = useLightningWrite(me.id);
  const act = (action: LightningAction) => write.mutate({ action, body: { id: item.id, version: item.version } });
  const ongoing = item.status === 'PENDING' || item.status === 'CONFIRMED';
  const beforeStart = Date.parse(item.now) < Date.parse(item.startsAt);
  const responding = ongoing && item.myStatus === 'INVITED' && Date.parse(item.now) < Date.parse(item.respondBy);
  if (editing) return <>
    <Heading title="번개약속 변경" subtitle="시간이나 장소가 바뀌면 친구들에게 다시 응답을 받아요." />
    <LightningForm me={me} meeting={item} onSaved={() => setEditing(false)} />
    <Button label="편집 닫기" variant="ghost" onPress={() => setEditing(false)} />
  </>;
  return <>
    <Row style={{ flexWrap: 'wrap' }}><Badge icon="zap">{lightningLabels[item.status]}</Badge>
      {item.myStatus && <Badge>{invitationLabels[item.myStatus]}</Badge>}</Row>
    <Heading title={activityLabels[item.activity]} subtitle={item.host ? '내가 보낸 번개약속' : `${item.hostName}님의 번개약속 초대`} />
    <Card>
      <Row><Icon name="calendar" /><T>{dateLabel(item.startsAt)}</T></Row>
      <Row style={{ alignItems: 'flex-start' }}><Icon name="map-pin" /><T style={{ flex: 1 }}>{item.venue} · {item.address}</T></Row>
      <Row><Icon name="clock" /><T>응답 마감 {dateLabel(item.respondBy)}</T></Row>
      {item.cost !== null && <T>예상 1인 비용 {won(item.cost)}</T>}
      {item.note ? <T>{item.note}</T> : null}
      <T type="caption" color={colors.textSecondary}>함께할 친구 한 명이 수락하면 성립해요. 보증금과 위치 체크인은 없어요.</T>
    </Card>
    {item.host && item.invitees.length > 0 && <Card>
      <T type="h3">초대 응답</T>
      {item.invitees.map(({ id, nickname, status }) => <Row key={id} style={{ justifyContent: 'space-between' }}><T>{nickname}</T><Badge>{invitationLabels[status]}</Badge></Row>)}
    </Card>}
    {responding && <>
      <Button label="번개약속 수락" busy={write.isPending} onPress={() => act('accept')} />
      <Button label="초대 거절" variant="secondary" disabled={write.isPending} onPress={() => act('decline')} />
    </>}
    {ongoing && beforeStart && item.myStatus === 'ACCEPTED' && <Button label="참석 취소" variant="secondary" busy={write.isPending} onPress={() => act('withdraw')} />}
    {item.host && ongoing && beforeStart && <>
      {me.socialMode === 'E' && <Button label="약속 변경" variant="secondary" onPress={() => setEditing(true)} />}
      {confirmCancel ? <Card><T>초대받은 친구들에게 약속 취소를 알려요.</T>
        <Button label="번개약속 취소 확인" busy={write.isPending} onPress={() => act('cancel')} />
        <Button label="약속 유지" variant="ghost" onPress={() => setConfirmCancel(false)} />
      </Card> : <Button label="번개약속 취소" variant="ghost" onPress={() => setConfirmCancel(true)} />}
    </>}
    {item.status === 'CONFIRMED' && !beforeStart && (item.host || item.myStatus === 'ACCEPTED') && (item.affirmed
      ? <T>내 만남 확인이 저장됐어요.</T>
      : <Button label="만났어요" busy={write.isPending} onPress={() => act('complete')} />)}
    <ErrorText error={write.error} />
  </>;
}

export function LightningDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const self = useData<Self>('self');
  const detail = useLightningDetail(self.data?.id, id);
  return <Screen back pageWidth={620}>
    {self.error || detail.error ? <ErrorText error={self.error || detail.error} retry={() => void (self.error ? self.refetch() : detail.refetch())} />
      : !self.data || detail.isPending ? <Skeleton />
        : detail.data ? <Detail key={detail.data.id} item={detail.data} me={self.data} />
          : <Empty title="열 수 없는 번개약속이에요" icon="zap" />}
  </Screen>;
}
