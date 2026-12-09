import { randomUUID } from 'expo-crypto';
import { router } from 'expo-router';
import { useState } from 'react';
import { Badge, Button, Card, Choice, ErrorText, Field, Heading, NavRow, Row, Skeleton, T } from '@/components/ui';
import { WishForm } from '@/features/experience-programs/ActivityDemand';
import { experienceHref, money, sessionTime } from '@/features/experience-programs/contract';
import { useData } from '@/lib/api';
import { useFriendAction, useFriendWallet, useGroupActivities, useGroupPrograms, useGroupRecommendations, type FriendActivity } from './api';

const stateLabels = { VOTING: '투표 중', CONFIRMED: '일정 확정', CANCELLED: '취소됨' };

export function FriendActivities({ room, peer, closePeer }: { room: string; peer?: string; closePeer: () => void }) {
  const read = useGroupActivities(room);
  const clock = useData('self').data?.now;
  const [form, setForm] = useState(false);
  const close = () => { setForm(false); closePeer(); };
  return <>
    <Heading title="우리끼리 소규모 활동" subtitle="그룹원 2~6명이 가능한 시간을 골라요. 비용은 1인 예상 금액이에요." />
    {peer || form ? <ActivityForm key={peer ?? 'all'} room={room} peer={peer} now={clock} close={close} />
      : <Button label="소규모 활동 제안하기" variant="secondary" icon="calendar" onPress={() => setForm(true)} />}
    {read.isPending && <Skeleton />}
    <ErrorText error={read.error} retry={() => void read.refetch()} />
    {read.data?.length === 0 && <T type="small">산책, 카페, 운동처럼 함께할 일을 제안해 보세요.</T>}
    {read.data?.map((activity) => <ActivityCard key={activity.id + ':' + activity.choices.join(',')} activity={activity} room={room} now={clock} />)}
  </>;
}

function ActivityForm({ room, peer, now, close }: { room: string; peer?: string; now?: string; close: () => void }) {
  const [request] = useState(randomUUID);
  const [title, setTitle] = useState('');
  const [venue, setVenue] = useState('');
  const [budget, setBudget] = useState('0');
  const [minutes, setMinutes] = useState('60');
  const [minimum, setMinimum] = useState('2');
  const [dates, setDates] = useState(['']);
  const wallet = useFriendWallet(Boolean(peer));
  const cost = peer ? wallet.data?.cost.pair : 0;
  const write = useFriendAction();
  const [loadedAt] = useState(Date.now);
  const current = now ? Date.parse(now) : loadedAt;
  const options = dates.map((date) => parseSeoulDateTime(date));
  const maxDate = current + 60 * 86_400_000;
  const valid = title.trim().length >= 2 && venue.trim().length >= 2 && /^\d+$/.test(budget) && Number(budget) <= 1000000
    && /^\d+$/.test(minutes) && Number(minutes) >= 15 && Number(minutes) <= 480
    && (peer || /^[2-6]$/.test(minimum))
    && options.every((time) => time != null && Date.parse(time) > current && Date.parse(time) <= maxDate)
    && new Set(options).size === options.length;
  return <Card>
    <Heading title={peer ? '2인 활동 제안' : '그룹 활동 제안'} subtitle={peer ? '상대도 가능한 시간에 투표하면 제안자가 일정을 확정할 수 있어요.' : undefined} />
    <Field label="활동 이름" value={title} onChangeText={setTitle} maxLength={80} />
    <Field label="만나는 장소" value={venue} onChangeText={setVenue} maxLength={120} />
    <Field label="1인 예상 비용 (원)" value={budget} onChangeText={setBudget} maxLength={7} keyboardType="number-pad" />
    <Field label="예상 소요 시간 (분)" value={minutes} onChangeText={setMinutes} maxLength={3} keyboardType="number-pad" />
    {!peer && <Field label="최소 참여 인원 (2–6명)" value={minimum} onChangeText={setMinimum} maxLength={1} keyboardType="number-pad" />}
    {dates.map((date, index) => <Field key={index} label={'일정 ' + (index + 1) + ' (서울 시각 · YYYY-MM-DD HH:mm)'}
      maxLength={16} value={date} onChangeText={(value) => setDates(dates.map((item, position) => position === index ? value : item))} />)}
    <Row style={{ flexWrap: 'wrap' }}>
      {dates.length < 3 && <Button label="일정 후보 추가" compact variant="ghost" onPress={() => setDates([...dates, ''])} />}
      {dates.length > 1 && <Button label="마지막 후보 삭제" compact variant="ghost" onPress={() => setDates(dates.slice(0, -1))} />}
    </Row>
    {peer && cost != null ? <T type="small">보유 {wallet.data?.balance ?? 0}P · 제안 비용 {cost}P</T> : null}
    <ErrorText error={write.error ?? wallet.error} />
    <Button label={cost ? '활동 제안 보내기 · ' + cost + 'P' : '활동 투표 열기'} busy={write.isPending}
      disabled={!valid || cost == null || (wallet.data?.balance ?? 0) < cost} onPress={() => write.mutate({
        rpc: 'friend_activity', action: 'propose', body: { room, id: request, peer, title: title.trim(),
          venue: venue.trim(), budget: Number(budget), minutes: Number(minutes), minimum: Number(minimum), options },
      }, { onSuccess: close })} />
    <Button label="작성 닫기" variant="ghost" onPress={close} />
  </Card>;
}

function parseSeoulDateTime(value: string) {
  if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(value)) return null;
  const local = Date.parse(value.replace(' ', 'T') + 'Z');
  if (!Number.isFinite(local) || new Date(local).toISOString().slice(0, 16).replace('T', ' ') !== value) return null;
  return value.replace(' ', 'T') + ':00+09:00';
}

function ActivityCard({ activity, room, now }: { activity: FriendActivity; room: string; now?: string }) {
  const write = useFriendAction();
  const [choices, setChoices] = useState(activity.choices);
  const [cancel, setCancel] = useState(false);
  const [loadedAt] = useState(Date.now);
  const time = now ? Date.parse(now) : loadedAt;
  const start = activity.chosen != null ? activity.options[activity.chosen - 1] : undefined;
  const end = start ? Date.parse(start) + activity.minutes * 60_000 : Infinity;
  const isVoting = activity.state === 'VOTING';
  const isConfirmed = activity.state === 'CONFIRMED';
  const available = (slot: string) => Date.parse(slot) > time;
  const canRecord = isConfirmed && activity.confirmed && !activity.attended && time >= end && time <= end + 7 * 86_400_000;
  const canCancel = activity.mine && (isVoting || (isConfirmed && Boolean(start && available(start))));
  const request = (action: 'vote' | 'confirm' | 'attend' | 'cancel', extras: { choices?: number[]; option?: number } = {}) =>
    write.mutate({ rpc: 'friend_activity', action, body: { room, id: activity.id, ...extras } });
  return <Card>
    <Badge tone={isConfirmed ? 'success' : 'neutral'}>{stateLabels[activity.state]} · {activity.private ? '2인' : '그룹 활동'}</Badge>
    <Heading title={activity.title} subtitle={activity.venue + ' · ' + activity.minutes + '분 · 1인 ' + money(activity.budget)} />
    {isVoting && <>
      <T type="small">최소 {activity.minimum}명 · 가능한 시간을 모두 골라 주세요.</T>
      {activity.options.map((slot, index) => <Row key={slot} style={{ flexWrap: 'wrap' }}>
        {available(slot) ? <Choice label={sessionTime(slot) + ' · ' + activity.votes[index] + '명'}
          active={choices.includes(index + 1)} onPress={() => setChoices(choices.includes(index + 1)
            ? choices.filter((choice) => choice !== index + 1) : [...choices, index + 1])} /> : <T type="small">{sessionTime(slot)} · 마감</T>}
        {activity.mine && available(slot) && activity.votes[index] >= activity.minimum && activity.choices.includes(index + 1)
          && <Button label={sessionTime(slot) + '로 확정'} compact variant="secondary" busy={write.isPending}
            onPress={() => request('confirm', { option: index + 1 })} />}
      </Row>)}
      <Button label="가능 시간 저장" busy={write.isPending}
        onPress={() => request('vote', { choices: choices.filter((choice) => available(activity.options[choice - 1])) })} />
    </>}
    {isConfirmed && start ? <T>{sessionTime(start)} · {activity.confirmed ? '내 참여 확정' : '그룹 활동 확정'}</T> : null}
    {canRecord && <Button label="내 참석 기록하기" variant="secondary" busy={write.isPending} onPress={() => request('attend')} />}
    {isConfirmed && activity.attended && <T type="small">내 참석을 기록했어요.</T>}
    {canCancel && <Button label={cancel ? '활동 취소 확인' : '활동 취소'} variant={cancel ? 'danger' : 'ghost'} busy={write.isPending}
      onPress={() => cancel ? request('cancel') : setCancel(true)} />}
    <ErrorText error={write.error} />
  </Card>;
}

export function GroupPrograms({ room }: { room: string }) {
  const region = useData('self').data?.region ?? '';
  const read = useGroupPrograms(room);
  const suggested = useGroupRecommendations(room);
  const write = useFriendAction();
  const open = (id: string) => router.push({ pathname: '/experiences/[id]', params: { id, friendRoom: room } });
  const shared = new Set(read.data?.map((program) => program.id));
  return <>
    <Heading title="다른 그룹도 만나는 프로그램" subtitle="그룹에 공유하고, 함께 갈 사람은 각자 신청 조건을 확인해요." />
    <ErrorText error={read.error ?? suggested.error ?? write.error} />
    {(read.isPending || suggested.isPending) && <Skeleton />}
    {read.data?.map((program) => <Card key={program.id}>
      <Heading title={program.title} subtitle={'그룹에 공유됨 · 1인 ' + money(program.price)} />
      <Button label="개별 참가 조건 보기" variant="secondary" onPress={() => open(program.id)} />
    </Card>)}
    {suggested.data?.filter((program) => !shared.has(program.id)).map((program) => <Card key={program.id}>
      <Heading title={program.title} subtitle={program.venue + ' · ' + sessionTime(program.starts)} />
      <T>{program.minutes}분 · 1인 {money(program.price)} · 신청 가능 {program.seats}명</T>
      <T type="small">{program.reason}</T>
      <NavRow href={experienceHref(program.id)} title="일정과 참가 조건 보기" icon="calendar" />
      <Button label="그룹에 프로그램 공유" variant="secondary" busy={write.isPending}
        onPress={() => write.mutate({ rpc: 'friend_program', action: 'share', body: { room, id: program.id } })} />
    </Card>)}
    <WishForm region={region} groupRoom={room} />
  </>;
}
