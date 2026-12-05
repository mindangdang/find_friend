import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Avatar } from '@/components/photos';
import { Badge, Button, Card, Empty, ErrorText, Heading, Icon, Row, Screen, Skeleton, T, useColors } from '@/components/ui';
import { useLightningSharing } from '@/features/experiences/lightning-sharing';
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
  const [confirmShare, setConfirmShare] = useState(false);
  const canShare = item.status === 'COMPLETED' && item.affirmed;
  const { status: sharing, change: share } = useLightningSharing(me.id, item.id, canShare);
  const write = useLightningWrite(me.id);
  const act = (action: LightningAction) => write.mutate({ action, body: { id: item.id, version: item.version } });
  const ongoing = item.status === 'PENDING' || item.status === 'CONFIRMED';
  const beforeStart = Date.parse(item.now) < Date.parse(item.startsAt);
  const responding = ongoing && item.myStatus === 'INVITED' && Date.parse(item.now) < Date.parse(item.respondBy);
  const status = lightningLabels[item.status];
  const response = item.myStatus && invitationLabels[item.myStatus];
  const confirmed = item.participants.filter(({ role }) => role !== 'CANDIDATE');
  const candidates = item.participants.filter(({ role }) => role === 'CANDIDATE');
  const roster = (people: Lightning['participants']) => people.map(({ id, nickname, photo, role }) =>
    <Row key={id}><Avatar name={nickname} path={photo} size={44} /><T>{nickname}</T>
      {role === 'HOST' && <Badge>개설자</Badge>}</Row>);
  if (editing) return <>
    <Heading title="번개약속 변경" subtitle="시간이나 장소가 바뀌면 친구들에게 다시 응답을 받아요." />
    <LightningForm me={me} meeting={item} onSaved={() => setEditing(false)} />
    <Button label="편집 닫기" variant="ghost" onPress={() => setEditing(false)} />
  </>;
  return <>
    <Row style={{ flexWrap: 'wrap' }}><Badge icon="zap">{status}</Badge>
      {response && response !== status && <Badge>{response}</Badge>}</Row>
    <Heading title={activityLabels[item.activity]} subtitle={item.host ? '내가 보낸 번개약속' : `${item.hostName}님의 번개약속 초대`} />
    <Card>
      <Row><Icon name="calendar" /><T>{dateLabel(item.startsAt)}</T></Row>
      <Row style={{ alignItems: 'flex-start' }}><Icon name="map-pin" /><T style={{ flex: 1 }}>{item.venue} · {item.address}</T></Row>
      <Row><Icon name="clock" /><T>응답 마감 {dateLabel(item.respondBy)}</T></Row>
      {item.cost !== null && <T>예상 1인 비용 {won(item.cost)}</T>}
      {item.note ? <T>{item.note}</T> : null}
      <T type="caption" color={colors.textSecondary}>함께할 친구 한 명이 수락하면 성립해요. 보증금과 위치 체크인은 없어요.</T>
    </Card>
    <Card>
      <T type="h3" accessibilityRole="header">{confirmed.length > 1 ? `확정 참석자 ${confirmed.length}명` : '개설자 · 수락한 친구 없음'}</T>
      {roster(confirmed)}
      {candidates.length > 0 && <>
        <T type="h3" accessibilityRole="header">함께 초대된 친구</T>
        {roster(candidates)}
      </>}
    </Card>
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
    {['CONFIRMED', 'COMPLETED'].includes(item.status) && !beforeStart && (item.host || item.myStatus === 'ACCEPTED') && (item.affirmed
      ? <T>내 만남 확인이 저장됐어요.</T>
      : <Button label="만났어요" busy={write.isPending} onPress={() => act('complete')} />)}
    {canShare && <Card>
      <T type="h3" accessibilityRole="header">그룹 기록에 공유</T>
      <T type="small">{item.host ? '공유하면 현재 그룹 구성원이 활동, 시간, 공개 장소를 볼 수 있어요.' :
        '개설자가 만남을 공유할 때 내 이름도 그룹 기록에 표시돼요.'}</T>
      {sharing.data !== undefined && <Button
        label={sharing.data ? '그룹 기록 공유 철회' : confirmShare ? '그룹 기록에 공유 확인' : '그룹 기록에 공유'}
        variant="secondary" busy={share.isPending}
        onPress={() => {
          if (!sharing.data && !confirmShare) { setConfirmShare(true); return; }
          share.mutate(!sharing.data, { onSuccess: () => setConfirmShare(false) });
        }} />}
      <ErrorText error={sharing.error ?? share.error} retry={sharing.error ? () => void sharing.refetch() : undefined} />
    </Card>}
    <ErrorText error={write.error} />
  </>;
}

export function LightningDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const self = useData('self');
  const detail = useLightningDetail(self.data?.id, id);
  return <Screen back pageWidth={620}>
    {self.error || detail.error ? <ErrorText error={self.error || detail.error} retry={() => void (self.error ? self.refetch() : detail.refetch())} />
      : !self.data || detail.isPending ? <Skeleton />
        : detail.data ? <Detail key={detail.data.id} item={detail.data} me={self.data} />
          : <Empty title="열 수 없는 번개약속이에요" icon="zap" />}
  </Screen>;
}
