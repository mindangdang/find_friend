import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { Badge, Busy, Button, Card, useColors, Empty, ErrorText, Field, Heading, Row, Screen, T } from '@/components/ui';
import { useActivity, useExperienceWrite, type Activity } from '@/features/activities/api';
import { useApp, useCommand, useData } from '@/lib/api';
import { mockMode } from '@/lib/config';
import { parseSeoul, seoulInput } from '@/lib/format';
import type { Meeting } from '@/lib/types';

export default function Propose() {
  const { groupId, meetingId, activity, suggestedAt } = useLocalSearchParams<{ groupId: string; meetingId?: string; activity?: string; suggestedAt?: string }>();
  const detail = useActivity(meetingId ? undefined : activity);
  const self = useData('self');
  const group = useData('group', { id: groupId }, Boolean(groupId) && !meetingId);
  const existing = useData('meeting', { id: meetingId }, Boolean(meetingId));
  if (self.isPending || (groupId && !meetingId && group.isPending) || (meetingId && existing.isPending) || (activity && !meetingId && detail.isFetching && !detail.data)) return <Screen back><Busy /></Screen>;
  if (self.error || existing.error || group.error) return <Screen back><ErrorText error={self.error ?? existing.error ?? group.error} retry={() => void (self.error ? self.refetch() : existing.error ? existing.refetch() : group.refetch())} /></Screen>;
  if (!meetingId && self.data?.socialMode !== 'E') return <Screen back><Empty title="새 약속은 E 모드에서 제안할 수 있어요" /></Screen>;
  if (!groupId || (meetingId && !existing.data)) return <Screen back><Empty title="열 수 없는 약속이에요" /></Screen>;
  if (activity && !meetingId && !detail.data?.hasPublicPlace) return <Screen back><Empty title="이 활동에는 약속을 제안할 공개 장소가 없어요" />
    <ErrorText error={detail.error} /></Screen>;
  return <ProposalForm key={meetingId ?? activity ?? groupId} groupId={groupId} existing={existing.data}
    activity={detail.data ?? undefined} intentTitle={group.data?.intentTitle} suggestedAt={suggestedAt} now={self.data?.now} />;
}

function ProposalForm({ groupId, existing, now, activity, suggestedAt, intentTitle }: {
  groupId: string; existing?: Meeting | null; now?: string; activity?: Activity; suggestedAt?: string; intentTitle?: string;
}) {
  const colors = useColors();
  const update = useCommand();
  const catalog = useExperienceWrite('experience_catalog_write');
  const [title, setTitle] = useState(existing?.title ?? activity?.title ?? intentTitle?.slice(0, 60) ?? '');
  const [place, setPlace] = useState(existing?.place ?? activity?.place ?? '');
  const [address, setAddress] = useState(existing?.address ?? activity?.address ?? '');
  const [lat, setLat] = useState(existing ? String(existing.lat) : '');
  const [lon, setLon] = useState(existing ? String(existing.lon) : '');
  const [candidates, setCandidates] = useState(() => [{ key: 0, text: seoulInput(new Date(
    suggestedAt && Number.isFinite(Date.parse(suggestedAt)) ? Date.parse(suggestedAt) :
      Math.max(activity?.startsAt ? Date.parse(activity.startsAt) : 0, (now ? Date.parse(now) : Date.now()) + 86400000),
  )) }]);
  const [nextKey, setNextKey] = useState(1);
  const [error, setError] = useState<string>();
  async function submit() {
    const valid = candidates.map(({ text }) => parseSeoul(text)).filter((item) => item !== null);
    if (valid.length !== candidates.length || new Set(valid).size !== valid.length) { setError('서울 시간 기준으로 서로 다른 날짜와 시간을 입력해 주세요.'); return; }
    if (activity) {
      setError(undefined);
      const uid = useApp.getState().uid;
      const result = await catalog.mutateAsync({ action: 'propose', body: { id: activity.id, groupId, candidates: valid } })
        .catch(() => undefined);
      if (result?.id && useApp.getState().uid === uid) router.replace({ pathname: '/meeting/[id]', params: { id: result.id } });
      return;
    }
    if (!lat.trim() || !lon.trim() || !Number.isFinite(Number(lat)) || !Number.isFinite(Number(lon)) || Math.abs(Number(lat)) > 90 || Math.abs(Number(lon)) > 180) {
      setError('공개 장소의 GPS 위도와 경도를 확인해 주세요.'); return;
    }
    setError(undefined);
    const plan = { title, place, address, lat: Number(lat), lon: Number(lon), candidates: valid };
    update.mutate(existing ? { action: 'revise_meeting', body: { ...plan, groupId, meetingId: existing.id } }
      : { action: 'propose_meeting', body: { ...plan, groupId } },
    { onSuccess: ({ id }) => { if (id) router.replace({ pathname: '/meeting/[id]', params: { id } }); } });
  }
  return <Screen back>
    <Heading title={existing ? '약속 변경' : '새 약속 제안'} subtitle="카페나 음식점처럼 여러 사람이 드나드는 공개 장소를 골라요." />
    {existing && <Badge tone="attention" icon="refresh-cw">기존 예치금은 환불되고 새 일정에 다시 투표해요.</Badge>}
    {activity ? <Card><T type="h3">{activity.title}</T><T>{activity.place} · {activity.address}</T></Card> : <Card>
      <Field label="약속 이름" value={title} onChangeText={setTitle} maxLength={60} placeholder="예: 토요일 커피 산책" />
      <Field label="공개 장소 이름" value={place} onChangeText={setPlace} maxLength={80} />
      <Field label="공개 장소 주소" value={address} onChangeText={setAddress} maxLength={160} />
      <Row>
        <View style={{ flex: 1 }}><Field label="장소 위도" value={lat} onChangeText={setLat} placeholder="37.555" keyboardType="decimal-pad" /></View>
        <View style={{ flex: 1 }}><Field label="장소 경도" value={lon} onChangeText={setLon} placeholder="126.922" keyboardType="decimal-pad" /></View>
      </Row>
      {mockMode && <Button label="가상 카페 위치 사용" variant="ghost" compact icon="map-pin" onPress={() => {
        setPlace('동네 커뮤니티 카페 (가상)'); setAddress('서울시 마포구 (개발 예시)'); setLat('37.555'); setLon('126.922');
      }} />}
    </Card>}
    <Card>
      <T type="h3">일정 후보</T>
      <T type="small" color={colors.textSecondary}>서울 시간 · YYYY-MM-DD HH:MM</T>
      {candidates.map(({ key, text }, index) => <Row key={key} style={{ alignItems: 'flex-end' }}>
        <View style={{ flex: 1 }}><Field label={`후보 ${index + 1}`} value={text} onChangeText={(value) => setCandidates((previous) => previous.map((item) => item.key === key ? { ...item, text: value } : item))} /></View>
        {candidates.length > 1 && <Button label="삭제" variant="ghost" onPress={() => setCandidates((previous) => previous.filter((item) => item.key !== key))} />}
      </Row>)}
      {candidates.length < 8 && <Button label="후보 추가" variant="secondary" icon="plus" onPress={() => { setCandidates([...candidates, { key: nextKey, text: '' }]); setNextKey(nextKey + 1); }} />}
    </Card>
    <ErrorText error={error ?? update.error ?? catalog.error} />
    <Button label="일정 투표 시작" icon="send" disabled={!title.trim() || !place.trim() || !address.trim()} busy={update.isPending || catalog.isPending} onPress={submit} />
  </Screen>;
}
