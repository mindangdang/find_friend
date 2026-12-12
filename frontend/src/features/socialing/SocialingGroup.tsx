import { randomUUID } from 'expo-crypto';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { z } from 'zod';
import { Button, Card, Choice, ErrorText, Field, Heading, Row, Screen, Skeleton, T } from '@/components/ui';
import { queryClient, useApp } from '@/lib/api';
import { choosePrivatePhoto, photoDataUrl, photoRequest } from '@/lib/private-photo';
import { rpcOutput } from '@/infrastructure/supabase/rpc';
import { Benefits } from './Benefits';
import { seoulTime } from './contract';

const shares = z.object({
  activity: z.string(),
  items: z.array(z.object({
    id: z.uuid(), note: z.string().nullable(), mission: z.string().nullable(), photo: z.boolean(),
    mine: z.boolean(), author: z.string().nullable(), createdAt: z.string(),
  })),
});
const missionPrompt = (activity: string) => {
  if (activity === 'boardgame') return '좋아하는 보드게임과 그 이유는 무엇인가요?';
  if (['doubles', 'running', 'hiking'].includes(activity)) return '이번 운동에서 이루고 싶은 목표가 있나요?';
  return '이 활동에서 같이 해 보고 싶은 것은 무엇인가요?';
};

export function SocialingGroup() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const uid = useApp((state) => state.uid);
  const room = z.uuid().safeParse(id);
  return <Screen back pageWidth={565}>
    <Heading title="우리 그룹" />
    {uid && room.success ? <GroupContent key={uid + room.data} room={room.data} uid={uid} /> : <T>그룹 주소를 확인해 주세요.</T>}
  </Screen>;
}

function GroupContent({ room, uid }: { room: string; uid: string }) {
  const key = [uid, 'socialing-shares', room];
  const list = useQuery({
    queryKey: key, gcTime: 0, retry: false, refetchInterval: 15_000,
    queryFn: () => rpcOutput('socialing_shares', 'list', { room }, shares),
  });
  const [note, setNote] = useState('');
  const [mission, setMission] = useState<'activity' | 'expectation'>();
  const [requestId, setRequestId] = useState(randomUUID);
  const [consent, setConsent] = useState(false);
  const [selected, setSelected] = useState<string>();
  const [confirm, setConfirm] = useState<string>();
  const [feedback, setFeedback] = useState('');
  const openPhoto = list.data?.items.find((item) => item.id === selected && item.photo);
  const photo = useQuery({
    queryKey: [...key, openPhoto?.id], enabled: Boolean(openPhoto), gcTime: 0, retry: false,
    queryFn: () => photoDataUrl(openPhoto!.id, 'socialing'),
  });
  const change = useMutation({
    mutationFn: async ({ action, id }: { action: 'post' | 'upload' | 'remove' | 'report'; id?: string }) => {
      if (action === 'upload') {
        const bytes = await choosePrivatePhoto();
        if (!bytes) return false;
        await photoRequest({ action: 'upload', scope: 'socialing', meeting: room, consent: '1' }, bytes);
      } else {
        await rpcOutput('socialing_shares', action, action === 'post'
          ? { room, id: requestId, note: note.trim(), mission } : { room, id }, z.boolean());
      }
      return true;
    },
    onSuccess: async (changed, { action, id }) => {
      if (!changed) return;
      if (action === 'post') { setNote(''); setMission(undefined); setRequestId(randomUUID()); }
      if (action === 'upload') setConsent(false);
      if (action === 'remove' && selected === id) setSelected(undefined);
      setConfirm(undefined);
      setFeedback(action === 'report' ? '공유 신고를 접수했어요.' : action === 'remove' ? '공유를 삭제했어요.' : '그룹에 공유했어요.');
      await queryClient.invalidateQueries({ queryKey: key });
    },
  });
  if (list.isPending) return <Skeleton />;
  if (list.error) return <ErrorText error={list.error} retry={() => void list.refetch()} />;
  return <>
    <Card>
      <Heading title="일상 공유" subtitle="소개를 마친 그룹 구성원만 볼 수 있어요." />
      <T type="small">미션은 선택이에요. 짧은 일상 이야기를 남겨도 좋아요.</T>
      <Row style={{ flexWrap: 'wrap' }}>
        <Choice label="활동 질문" active={mission === 'activity'} onPress={() => setMission(mission === 'activity' ? undefined : 'activity')} />
        <Choice label="첫 만남에 바라는 점" active={mission === 'expectation'} onPress={() => setMission(mission === 'expectation' ? undefined : 'expectation')} />
      </Row>
      {mission && <T>{mission === 'activity' ? missionPrompt(list.data.activity) : '첫 만남에서 함께 하고 싶은 작은 일이 있나요?'}</T>}
      <Field label="그룹에 남길 이야기" value={note} onChangeText={setNote} maxLength={240} multiline editable={!change.isPending} />
      <Button label="이야기 공유" disabled={!note.trim()} busy={change.isPending} onPress={() => change.mutate({ action: 'post' })} />
      <Choice label="사진 속 모든 사람이 그룹 공유에 동의했어요" active={consent} onPress={() => setConsent(!consent)} />
      <Button label="사진 한 장 공유" variant="secondary" disabled={!consent} busy={change.isPending}
        onPress={() => change.mutate({ action: 'upload' })} />
      <T type="small">사진은 30일 동안 볼 수 있어요.</T>
      {Boolean(feedback) && <T accessibilityLiveRegion="polite">{feedback}</T>}
      <ErrorText error={change.error} />
    </Card>
    {list.data.items.map((item) => <Card key={item.id}>
      <T type="h3">{item.author || '그룹 친구'}</T>
      <T type="small">{seoulTime(item.createdAt)}{item.mission ? ' · 선택 미션' : ''}</T>
      {Boolean(item.note) && <T>{item.note}</T>}
      {item.photo && <Button label={selected === item.id ? '사진 닫기' : '그룹 사진 보기'} variant="secondary"
        onPress={() => setSelected(selected === item.id ? undefined : item.id)} />}
      {openPhoto?.id === item.id && <>
        {photo.isPending && <Skeleton count={1} />}
        {photo.data ? <Image source={photo.data} contentFit="contain" cachePolicy="none" accessibilityLabel="그룹에 공유한 사진"
          style={{ width: '100%', height: 190 }} /> : null}
        <ErrorText error={photo.error} />
      </>}
      <Button label={(item.mine ? '공유 삭제' : '공유 신고') + (confirm === item.id ? ' 확인' : '')}
        variant="ghost" busy={change.isPending}
        onPress={() => confirm === item.id ? change.mutate({ action: item.mine ? 'remove' : 'report', id: item.id }) : setConfirm(item.id)} />
    </Card>)}
    <Benefits room={room} uid={uid} />
  </>;
}
