import { useMutation, useQuery } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { launchImageLibraryAsync } from 'expo-image-picker';
import { useState } from 'react';
import { z } from 'zod';
import { Button, Choice, ErrorText, Row, Skeleton, T, useColors } from '@/components/ui';
import { idSchema } from '@/infrastructure/supabase/contracts';
import { queryClient, supabase, useApp } from '@/lib/api';
import { apiKey, apiUrl } from '@/lib/config';

const gallerySchema = z.object({ canUpload: z.boolean(), photos: z.array(z.object({ id: idSchema, mine: z.boolean(), shared: z.boolean() })) });

type PhotoAction = 'delete' | 'report' | 'withdraw' | 'restore';

async function photoRequest(params: Record<string, string>, bytes?: Uint8Array<ArrayBuffer>) {
  const { data } = await supabase.auth.getSession();
  if (!data.session) throw new Error('다시 로그인해 주세요.');
  const response = await fetch(apiUrl + '/functions/v1/memory-photos?' + new URLSearchParams(params), {
    method: 'POST', body: bytes,
    headers: { apikey: apiKey, Authorization: 'Bearer ' + data.session.access_token, ...(bytes ? { 'Content-Type': 'image/jpeg' } : {}) },
  });
  if (!response.ok) throw new Error('사진 요청을 완료하지 못했어요. 그룹 접근 권한이나 이미지 크기를 확인해 주세요.');
  return response;
}

async function choosePrivatePhoto() {
  const result = await launchImageLibraryAsync({ mediaTypes: ['images'], allowsMultipleSelection: false, exif: false });
  if (result.canceled) return undefined;
  const asset = result.assets[0];
  const edit = ImageManipulator.manipulate(asset.uri);
  if (Math.max(asset.width, asset.height) > 1100) edit.resize(asset.width >= asset.height ? { width: 1100 } : { height: 1100 });
  const image = await edit.renderAsync();
  try {
    const { base64 } = await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.76, base64: true });
    if (!base64) throw new Error('선택한 사진을 열 수 없어요.');
    return Uint8Array.from(atob(base64), (byte) => byte.charCodeAt(0));
  } finally {
    image.release();
    edit.release();
  }
}

async function photoDataUrl(id: string) {
  const response = await photoRequest({ action: 'read', photo: id });
  const bytes = new Uint8Array(await response.arrayBuffer());
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i += 8192) chunks.push(String.fromCharCode(...bytes.subarray(i, i + 8192)));
  return 'data:image/jpeg;base64,' + btoa(chunks.join(''));
}

export function MemoryPhotos({ meetingId }: { meetingId: string }) {
  const uid = useApp((state) => state.uid);
  const colors = useColors();
  const key = [uid, 'memory_photos', meetingId];
  const [consent, setConsent] = useState(false);
  const [selected, setSelected] = useState<string>();
  const [confirm, setConfirm] = useState<PhotoAction>();
  const [feedback, setFeedback] = useState('');
  const gallery = useQuery({
    queryKey: key, enabled: Boolean(uid), gcTime: 0, refetchInterval: 15000,
    queryFn: async () => gallerySchema.parse(await (await photoRequest({ action: 'list', meeting: meetingId })).json()),
  });
  const active = gallery.data?.photos.find((item) => item.id === selected);
  const photo = useQuery({
    queryKey: [...key, active?.id], enabled: Boolean(active), gcTime: 0,
    queryFn: () => photoDataUrl(active!.id),
  });
  const change = useMutation({
    mutationFn: async (action: 'upload' | PhotoAction) => {
      setFeedback('');
      if (action === 'upload') {
        const bytes = await choosePrivatePhoto();
        if (!bytes) return false;
        await photoRequest({ action, meeting: meetingId, consent: '1' }, bytes);
      } else if (active) await photoRequest({ action, photo: active.id });
      return true;
    },
    onSuccess: async (changed, action) => {
      if (!changed) return;
      if (action === 'delete') setSelected(undefined);
      if (action === 'report') setFeedback('사진 신고를 접수했어요.');
      if (action === 'withdraw') setFeedback('이제 나만 볼 수 있어요.');
      if (action === 'restore') setFeedback('그룹에 다시 공유했어요.');
      if (action === 'upload') setConsent(false);
      setConfirm(undefined);
      await queryClient.invalidateQueries({ queryKey: key });
    },
  });
  const ask = (action: PhotoAction) => confirm === action ? change.mutate(action) : setConfirm(action);
  if (gallery.isPending) return <Skeleton count={1} />;
  if (gallery.error) return <ErrorText error={gallery.error} retry={() => void gallery.refetch()} />;
  return <>
    {gallery.data?.photos.length ? <Row style={{ flexWrap: 'wrap' }}>{gallery.data.photos.map((item, index) =>
      <Choice key={item.id} label={item.shared ? `그룹 사진 ${index + 1}` : `나만 보는 사진 ${index + 1}`} active={selected === item.id}
        onPress={() => { setSelected(selected === item.id ? undefined : item.id); setConfirm(undefined); setFeedback(''); }} />)}</Row> :
      <T color={colors.textSecondary}>공유한 사진이 아직 없어요.</T>}
    {active && <>
      {photo.isPending && <Skeleton count={1} />}
      {photo.data && <Image source={photo.data} contentFit="contain" cachePolicy="none" alt="그룹에 공유한 추억 사진"
        style={{ width: '100%', height: 190 }} />}
      <ErrorText error={photo.error} />
      {active.mine ? <Row style={{ flexWrap: 'wrap' }}>
        <Button label={confirm === 'delete' ? '사진 삭제 확인' : '내 사진 삭제'} variant="ghost" busy={change.isPending}
          onPress={() => ask('delete')} />
        {active.shared ? <Button label={confirm === 'withdraw' ? '공유 철회 확인' : '공유 철회'} variant="ghost" busy={change.isPending}
          onPress={() => ask('withdraw')} /> :
          <Button label={confirm === 'restore' ? '그룹에 다시 공유 확인' : '그룹에 다시 공유'} variant="ghost" busy={change.isPending}
            onPress={() => ask('restore')} />}
      </Row> : <Button label={confirm === 'report' ? '사진 신고 확인' : '사진 신고'} variant="ghost" busy={change.isPending}
        onPress={() => ask('report')} />}
    </>}
    {gallery.data?.canUpload && <>
      <T color={colors.textSecondary}>그룹 구성원과만 공유돼요. 사진 속 사람 모두에게 동의를 받은 뒤 올려 주세요.</T>
      <Choice label="사진 속 모든 사람의 그룹 공유 동의를 받았어요" active={consent} onPress={() => setConsent(!consent)} />
      <Button label="사진 한 장 선택" variant="secondary" busy={change.isPending} disabled={!consent} onPress={() => change.mutate('upload')} />
    </>}
    {feedback && <T>{feedback}</T>}
    <ErrorText error={change.error} />
  </>;
}
