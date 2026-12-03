import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Badge, Busy, Button, Card, Choice, colors, Empty, ErrorText, Heading, Screen, T } from '@/components/ui';
import { useCommand, useData } from '@/lib/api';
import { mockMode } from '@/lib/config';
import { currentLocation } from '@/lib/location';
import type { Meeting } from '@/lib/types';

export default function Checkin() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const meeting = useData<Meeting | null>('meeting', { id }, Boolean(id));
  const update = useCommand();
  const [consent, setConsent] = useState(false);
  const [locating, setLocating] = useState(false);
  const [error, setError] = useState<unknown>();
  if (meeting.isPending) return <Screen back><Busy /></Screen>;
  if (meeting.error) return <Screen back><ErrorText error={meeting.error} retry={() => void meeting.refetch()} /></Screen>;
  if (!meeting.data) return <Screen back><Empty title="열 수 없는 약속이에요" /></Screen>;
  const m = meeting.data;
  const checked = update.data?.status === 'CHECKED_IN' || m.myDeposit === 'REFUNDED' && ['CONFIRMED','VERIFIED'].includes(m.status);
  const eligible = m.canCheckIn && m.myDeposit === 'HELD';
  async function check() {
    setLocating(true);
    setError(undefined);
    try { update.mutate({ action: 'checkin', body: { meetingId: id, ...await currentLocation() } }); }
    catch (problem) { setError(problem); }
    finally { setLocating(false); }
  }
  return <Screen back>
    <Heading title="약속 장소 체크인" subtitle={m.place} />
    <Card>
      {checked ? <>
        <Badge icon="check-circle">체크인 완료</Badge><T>정상 참석이 기록됐어요. 예치한 테스트 보증금은 전액 반환됐어요.</T>
        <Button label="약속으로 돌아가기" onPress={() => router.canGoBack() ? router.back() : router.replace({ pathname: '/meeting/[id]', params: { id } })} />
      </> : <>
        <T color={colors.muted}>체크인할 때 한 번만 위치를 확인해요. 구성원에게는 체크인 결과만 보여요.</T>
        <Choice label="체크인 위치 확인에 동의해요" active={consent} icon="check" onPress={() => setConsent(!consent)} />
        {!eligible && <T color={colors.muted}>예치 상태와 체크인 가능 시간을 확인해 주세요.</T>}
        <ErrorText error={error ?? update.error} />
        <Button label="현재 위치로 인증" icon="map-pin" disabled={!eligible || !consent} busy={locating || update.isPending} onPress={() => void check()} />
        {mockMode && <Button label="개발용 · 약속 장소에서 체크인" variant="secondary" disabled={!eligible || !consent || update.isPending}
          onPress={() => { setError(undefined); update.mutate({ action: 'mock_checkin', body: { meetingId: id } }); }} />}
      </>}
    </Card>
  </Screen>;
}
