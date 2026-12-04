import { router, useLocalSearchParams } from 'expo-router';
import { randomUUID } from 'expo-crypto';
import { useState } from 'react';
import { Avatar } from '@/components/photos';
import { Badge, Button, Card, Choice, Empty, ErrorText, Field, Heading, Row, Screen, Skeleton, T, useColors } from '@/components/ui';
import { activityLabels } from '@/features/meeting-intents/api';
import { useData } from '@/lib/api';
import { dateLabel, parseSeoul, seoulInput } from '@/lib/format';
import type { Self } from '@/lib/types';
import { lightningActivities, useLightningCandidates, useLightningGroups, useLightningWrite, type Lightning } from './api';

import { lightningPrefill } from './prefill';
import { VenuePicker } from './VenuePicker';

const presets = [['now', '지금부터 20분 뒤'], ['30min', '30분 후'], ['hour', '1시간 후'], ['tonight', '오늘 저녁'], ['custom', '직접 선택']] as const;

type FormProps = { me: Self; meeting?: Lightning; target?: string; groupId?: string; onSaved: (data: Lightning) => void };

export function LightningForm({ me, meeting, target, groupId, onSaved }: FormProps) {
  const colors = useColors();
  const [requestId] = useState(randomUUID);
  const [group, setGroup] = useState(groupId ?? '');
  const [selection, setSelection] = useState<string[]>(target ? [target] : []);
  const [activityEdit, setActivity] = useState<Lightning['activity']>();
  const [venueId, setVenueId] = useState(meeting?.venueId ?? '');
  const [preset, setPreset] = useState<(typeof presets)[number][0]>();
  const [start, setStart] = useState<string>();
  const [deadline, setDeadline] = useState(meeting && Date.parse(meeting.respondBy) > Date.parse(me.now) + 300000 ? seoulInput(new Date(meeting.respondBy)) : '');
  const [note, setNote] = useState(meeting?.note ?? '');
  const [cost, setCost] = useState(meeting?.cost?.toString() ?? '');
  const choices = useLightningGroups(me.id, target, !meeting);
  const resolved = choices.data?.some(({ id }) => id === group) ? group : choices.data?.length === 1 ? choices.data[0].id : '';
  const candidates = useLightningCandidates(me.id, meeting ? undefined : resolved);
  const write = useLightningWrite(me.id);
  const chosenFriends = candidates.data?.filter((person) => selection.includes(person.id)) ?? [];
  const recipients = chosenFriends.map(({ id }) => id);
  const proposed = lightningPrefill(chosenFriends.flatMap(({ intent }) => intent ? [intent] : []), Date.parse(me.now));
  const preferredActivity = lightningActivities.find((item) => item === proposed.activity);
  const activity = activityEdit ?? meeting?.activity ?? (proposed.conflictingActivities ? undefined : preferredActivity ?? 'coffee');
  const timeChoice = preset ?? (meeting || proposed.startsAt ? 'custom' : '30min');
  const startValue = start ?? seoulInput(new Date(meeting?.startsAt ?? proposed.startsAt ?? Date.parse(me.now) + 3600000));
  const startsAt = timeChoice === 'custom' ? parseSeoul(startValue) : null;
  const respondBy = deadline.trim() ? parseSeoul(deadline) : null;
  const error = write.error || choices.error || candidates.error;

  if (!meeting && choices.isPending) return <Skeleton />;
  if (!meeting && choices.error) return <ErrorText error={choices.error} retry={() => void choices.refetch()} />;
  if (!meeting && !choices.data?.length) return <Empty icon="users" title="함께 만났던 친구가 아직 없어요">
    <T>같은 그룹에서 만남 인증을 함께한 친구를 초대할 수 있어요.</T>
  </Empty>;

  return <>
    {!meeting && <>
      <Card>
        <T type="h3">함께 만났던 그룹</T>
        {choices.data?.length === 1 ? <T>{choices.data[0].name}</T> :
        <Row style={{ flexWrap: 'wrap' }}>{choices.data?.map(({ id, name }) => <Choice key={id} label={name} active={id === resolved}
          onPress={() => { setGroup(id); setSelection(target ? [target] : []); }} />)}</Row>}
      </Card>
      {Boolean(resolved) && <Card>
        <T type="h3">초대할 친구</T>
        {recipients.length > 0 && <T type="small">선택한 친구 · {chosenFriends.map(({ nickname }) => nickname).join(", ")}</T>}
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
      {!activityEdit && proposed.conflictingActivities && <T type="small">친구들이 원하는 활동이 달라요. 함께 할 활동을 골라 주세요.</T>}
      <Row style={{ flexWrap: 'wrap' }}>{lightningActivities.map((item) => <Choice key={item}
        label={activityLabels[item]} active={activity === item} onPress={() => setActivity(item)} />)}</Row>
    </Card>
    <VenuePicker uid={me.id} selected={venueId} initialName={meeting?.venue} onSelect={setVenueId} />
    <Card>
      <T type="h3">언제 만날까요?</T>
      <Row style={{ flexWrap: 'wrap' }}>{presets.map(([key, label]) => <Choice key={key} label={label} active={timeChoice === key} onPress={() => setPreset(key)} />)}</Row>
      {!preset && proposed.startsAt && <T type="small">친구가 만날 수 있는 시간을 반영했어요.</T>}
      {!preset && proposed.conflictingTimes && <T type="small">친구들의 가능 시간이 겹치지 않아요. 시작 시간을 정해 주세요.</T>}
      {timeChoice === 'custom' && <Field label="시작 시간 (한국 시간)" placeholder="YYYY-MM-DD HH:mm" value={startValue} onChangeText={setStart} />}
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
      disabled={!venueId || !activity || (!meeting && recipients.length < 1) || (timeChoice === 'custom' && !startsAt)
        || Boolean(deadline.trim() && !respondBy) || Boolean(cost && (!/^\d+$/.test(cost) || Number(cost) > 1000000))}
      onPress={() => write.mutate({ action: meeting ? 'revise' : 'create', body: {
        id: meeting?.id, version: meeting?.version, requestId, groupId: resolved, recipients, activity, venueId,
        preset: timeChoice, startsAt, respondBy, note, cost: cost ? Number(cost) : null,
      } }, { onSuccess: onSaved })} />
  </>;
}

export function NewLightning() {
  const { target, groupId } = useLocalSearchParams<{ target?: string; groupId?: string }>();
  const self = useData('self');
  return <Screen back pageWidth={620}>
    <Heading title="번개약속 제안" subtitle="함께 만났던 친구에게 가볍게 다시 만나자고 제안해요." />
    {self.error ? <ErrorText error={self.error} retry={() => void self.refetch()} /> : !self.data ? <Skeleton />
      : self.data.socialMode !== 'E' ? <Empty title="E 모드에서 번개약속을 제안할 수 있어요" icon="zap" />
      : <LightningForm me={self.data} target={target} groupId={groupId} onSaved={(item) =>
        router.replace({ pathname: '/lightning/[id]', params: { id: item.id } })} />}
  </Screen>;
}
