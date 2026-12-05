import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { feedback } from '@/design/theme';
import { Badge, Busy, Button, Card, Choice, useColors, Empty, ErrorText, Heading, Icon, Row, Screen, T } from '@/components/ui';
import { useApp } from '@/lib/api';
import { requestCheckinChallenge, useMeeting, useMeetingCommand } from '@/features/meetings/api';
import { mockMode } from '@/lib/config';
import { dateLabel, timeLabel } from '@/lib/format';
import { captureLocation, ensureLocationAccess } from '@/lib/location';

export default function Checkin() {
  const colors = useColors();
  const { id, from } = useLocalSearchParams<{ id: string; from?: string }>();
  const uid = useApp((state) => state.uid);
  const meeting = useMeeting(id);
  const update = useMeetingCommand();
  const [consent, setConsent] = useState(false);
  const [locating, setLocating] = useState(false);
  const [error, setError] = useState<unknown>();
  if (meeting.isPending) return <Screen back><Busy /></Screen>;
  if (meeting.error) return <Screen back><ErrorText error={meeting.error} retry={() => void meeting.refetch()} /></Screen>;
  if (!meeting.data) return <Screen back><Empty title="열 수 없는 약속이에요" /></Screen>;
  const m = meeting.data;
  const checked = update.data?.status === 'CHECKED_IN' || m.participants.some((person) => person.id === uid && person.state === 'CHECKED_IN');
  const eligible = m.canCheckIn && m.myDeposit === 'HELD';
  const now = new Date(m.now).getTime();
  const status = checked ? '체크인 완료' : m.closedAt || (m.checkinClosesAt && now > new Date(m.checkinClosesAt).getTime()) ?
    '체크인 시간이 지났어요' : m.checkinOpensAt && now < new Date(m.checkinOpensAt).getTime() ? '아직 체크인 시간이 아니에요' :
    m.myDeposit !== 'HELD' ? '보증금 예치를 먼저 완료해 주세요' : eligible ? '지금 체크인할 수 있어요' : '지금은 체크인할 수 없어요';
  const completed = { onSuccess: () => feedback('success') };
  async function check() {
    setLocating(true);
    setError(undefined);
    try {
      await ensureLocationAccess();
      const { nonce } = await requestCheckinChallenge(id);
      const location = await captureLocation();
      await update.mutateAsync({ action: 'checkin', body: { meetingId: id, nonce, ...location } }, completed);
    }
    catch (problem) { setError(problem); }
    finally { setLocating(false); }
  }
  return <Screen back pageWidth={570} dock={!checked && eligible ? <Button label="현재 위치로 체크인" icon="map-pin"
    disabled={!consent} busy={locating || update.isPending} onPress={() => void check()} /> : undefined}>
    <Heading title="GPS 체크인" subtitle={m.title} />
    <Card>
      <Badge tone={checked ? 'success' : eligible ? 'strong' : 'warning'} icon={checked ? 'check-circle' : 'clock'}>{status}</Badge>
      <Row><Icon name="map-pin" size={17} /><T type="h3" style={{ flex: 1 }}>{m.place}</T></Row>
      <T color={colors.textSecondary}>{m.address}</T>
      <T>{dateLabel(m.startsAt)}</T>
      {m.checkinOpensAt && m.checkinClosesAt ? <T type="small" color={colors.textSecondary}>
        체크인 가능 · {dateLabel(m.checkinOpensAt)}~{timeLabel(m.checkinClosesAt)}
      </T> : null}
    </Card>
    {checked ? <>
      <T>{m.myDeposit === 'REFUNDED' ? '정상 참석이 기록됐어요. 예치한 보증금은 전액 반환됐어요.' :
        '정상 참석이 기록됐어요. 예치한 보증금은 전액 반환돼요.'}</T>
      <Button label="약속으로 돌아가기" onPress={() => from !== 'meetings' && router.canGoBack() ? router.back() :
        router.replace({ pathname: '/meeting/[id]', params: { id } })} />
    </> : <Card>
      <T type="h3">위치 사용 안내</T>
      <T color={colors.textSecondary}>약속 장소 도착을 확인할 때 한 번만 위치를 사용해요. 그룹에는 체크인 결과만 보여요.</T>
      {eligible && <Choice label="체크인 위치 확인에 동의해요" active={consent} icon="check" onPress={() => setConsent(!consent)} />}
      <ErrorText error={error ?? update.error} />
      {mockMode && eligible && <Button label="개발용 · 약속 장소에서 체크인" variant="secondary" disabled={!consent || locating || update.isPending}
        onPress={() => { setError(undefined); update.mutate({ action: 'mock_checkin', body: { meetingId: id } }, completed); }} />}
    </Card>}
  </Screen>;
}
