import { router, useLocalSearchParams } from 'expo-router';
import { randomUUID } from 'expo-crypto';
import { useState } from 'react';
import { Avatar } from '@/components/photos';
import { Badge, Button, Card, Choice, Empty, ErrorText, Field, Heading, Row, Screen, Skeleton, T, useColors } from '@/components/ui';
import { activityLabels } from '@/features/meeting-intents/api';
import { useData } from '@/lib/api';
import { dateLabel, parseSeoul, seoulInput } from '@/lib/format';
import type { Self } from '@/lib/types';
import { lightningActivities, useLightningCandidates, useLightningGroups, useLightningVenues, useLightningWrite, type Lightning } from './api';

const presets = [['now', '지금부터 20분 뒤'], ['30min', '30분 후'], ['hour', '1시간 후'], ['tonight', '오늘 저녁'], ['custom', '직접 선택']] as const;

type FormProps = { me: Self; meeting?: Lightning; target?: string; groupId?: string; onSaved: (data: Lightning) => void };

export function LightningForm({ me, meeting, target, groupId, onSaved }: FormProps) {
  const colors = useColors();
  const [requestId] = useState(randomUUID);
  const [group, setGroup] = useState(groupId ?? '');
  const [selection, setSelection] = useState<string[]>(target ? [target] : []);
  const [activity, setActivity] = useState<Lightning['activity']>(meeting?.activity ?? 'coffee');
  const [venueId, setVenueId] = useState(meeting?.venueId ?? '');
  const [venueQuery, setVenueQuery] = useState('');
  const [preset, setPreset] = useState<(typeof presets)[number][0]>(meeting ? 'custom' : '30min');
  const [start, setStart] = useState(seoulInput(new Date(meeting?.startsAt ?? Date.parse(me.now) + 3600000)));
  const [deadline, setDeadline] = useState(meeting ? seoulInput(new Date(meeting.respondBy)) : '');
  const [note, setNote] = useState(meeting?.note ?? '');
  const [cost, setCost] = useState(meeting?.cost?.toString() ?? '');
  const choices = useLightningGroups(me.id, target, !meeting);
  const resolved = choices.data?.some(({ id }) => id === group) ? group : choices.data?.length === 1 ? choices.data[0].id : '';
  const candidates = useLightningCandidates(me.id, meeting ? undefined : resolved);
  const venues = useLightningVenues(me.id);
  const write = useLightningWrite(me.id);
  const startsAt = preset === 'custom' ? parseSeoul(start) : null;
  const respondBy = deadline.trim() ? parseSeoul(deadline) : null;
  const recipients = selection.filter((id) => candidates.data?.some((person) => person.id === id));
  const venueChoices = venues.data?.filter(({ name, address }) => (name + ' ' + address).toLowerCase().includes(venueQuery.trim().toLowerCase()));
  const error = write.error || choices.error || candidates.error || venues.error;

  if (!meeting && choices.isPending) return <Skeleton />;
  if (!meeting && choices.error) return <ErrorText error={choices.error} retry={() => void choices.refetch()} />;
  if (!meeting && !choices.data?.length) return <Empty icon="users" title="함께 만났던 친구가 아직 없어요">
    <T>같은 그룹에서 만남 인증을 함께한 친구를 초대할 수 있어요.</T>
  </Empty>;

  return <>
    {!meeting && <>
      <Card>
        <T type="h3">함께 만났던 그룹</T>
        <Row style={{ flexWrap: 'wrap' }}>{choices.data?.map(({ id, name }) => <Choice key={id} label={name} active={id === resolved}
          onPress={() => { setGroup(id); setSelection(target ? [target] : []); }} />)}</Row>
      </Card>
      {Boolean(resolved) && <Card>
        <T type="h3">초대할 친구</T>
        <T type="caption" color={colors.textSecondary}>친구를 1~5명 고르세요. 초대할 친구들도 서로 인증 만남에서 함께한 적이 있어야 해요.</T>
        {candidates.isPending && <Skeleton />}
        {candidates.data?.map((person) => {
          const selected = selection.includes(person.id);
          return <Row key={person.id}>
            <Avatar name={person.nickname} path={person.photo} size={42} />
            <Choice label={person.nickname} active={selected}
              onPress={() => setSelection((list) => selected ? list.filter((id) => id !== person.id) : list.length < 5 ? [...list, person.id] : list)} />
            {person.intent && <Badge>{activityLabels[person.intent.activity]}</Badge>}
          </Row>;
        })}
      </Card>}
    </>}
    <Card>
      <T type="h3">같이 할 활동</T>
      <Row style={{ flexWrap: 'wrap' }}>{lightningActivities.map((item) => <Choice key={item}
        label={activityLabels[item]} active={activity === item} onPress={() => setActivity(item)} />)}</Row>
    </Card>
    <Card>
      <T type="h3">공개 장소</T>
      <Field label="장소 이름 또는 주소 검색" value={venueQuery} onChangeText={setVenueQuery} />
      {venues.isPending && <Skeleton />}
      {venueChoices?.slice(0, 8).map(({ id, name, address }) => <Row key={id} style={{ flexWrap: 'wrap' }}>
        <Choice label={name} active={venueId === id} onPress={() => setVenueId(id)} />
        <T type="caption" color={colors.textSecondary}>{address}</T>
      </Row>)}
      {venueChoices?.length === 0 && <T type="caption">등록된 공개 장소 중 검색 조건에 맞는 곳이 없어요.</T>}
      {Boolean(venueId) && <T type="caption">선택한 장소 · {venues.data?.find((item) => item.id === venueId)?.name ?? meeting?.venue}</T>}
    </Card>
    <Card>
      <T type="h3">언제 만날까요?</T>
      <Row style={{ flexWrap: 'wrap' }}>{presets.map(([key, label]) => <Choice key={key} label={label} active={preset === key} onPress={() => setPreset(key)} />)}</Row>
      {preset === 'custom' && <Field label="시작 시간 (한국 시간)" placeholder="YYYY-MM-DD HH:mm" value={start} onChangeText={setStart} />}
      <Field label="응답 마감 (한국 시간, 선택)" placeholder="비우면 시작 5분 전까지" value={deadline} onChangeText={setDeadline} />
      {respondBy ? <T type="caption">{dateLabel(respondBy)}까지</T> : null}
    </Card>
    <Card>
      <Field label="예상 1인 비용 (원, 선택)" value={cost} onChangeText={setCost} keyboardType="number-pad" maxLength={7} />
      <Field label="한 줄 설명 (선택)" value={note} onChangeText={setNote} maxLength={80} placeholder="예: 공원 입구에서 만나요" />
      <T type="caption" color={colors.textSecondary}>보증금 없이 만나요. 함께할 친구 한 명이 수락하면 약속이 성립해요.</T>
    </Card>
    <ErrorText error={error} />
    <Button label={meeting ? '변경하고 다시 초대' : '번개약속 초대 보내기'} icon="zap" busy={write.isPending}
      disabled={!venueId || (!meeting && recipients.length < 1) || (preset === 'custom' && !startsAt)
        || Boolean(deadline.trim() && !respondBy) || Boolean(cost && (!/^\d+$/.test(cost) || Number(cost) > 1000000))}
      onPress={() => write.mutate({ action: meeting ? 'revise' : 'create', body: {
        id: meeting?.id, version: meeting?.version, requestId, groupId: resolved, recipients, activity, venueId,
        preset, startsAt, respondBy, note, cost: cost ? Number(cost) : null,
      } }, { onSuccess: onSaved })} />
  </>;
}

export function NewLightning() {
  const { target, groupId } = useLocalSearchParams<{ target?: string; groupId?: string }>();
  const self = useData<Self>('self');
  return <Screen back pageWidth={620}>
    <Heading title="번개약속 제안" subtitle="함께 만났던 친구에게 가볍게 다시 만나자고 제안해요." />
    {self.error ? <ErrorText error={self.error} retry={() => void self.refetch()} /> : !self.data ? <Skeleton />
      : self.data.socialMode !== 'E' ? <Empty title="E 모드에서 번개약속을 제안할 수 있어요" icon="zap" />
      : <LightningForm me={self.data} target={target} groupId={groupId} onSaved={(item) =>
        router.replace({ pathname: '/lightning/[id]', params: { id: item.id } })} />}
  </Screen>;
}
