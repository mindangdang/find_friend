import { router } from 'expo-router';
import { useState } from 'react';
import { Button, Card, Choice, Empty, ErrorText, Field, Heading, NavRow, Row, Screen, Skeleton, T, useColors } from '@/components/ui';
import { useOwnStory } from './api';
import { StoryActivityFields, type StoryActivityDraft } from './StoryActivityFields';
import { StoryBubble, StoryDetails } from './StoryPreview';
import { chooseStoryPhoto, StoryPhoto, StoryPhotoImage } from './StoryPhoto';
import { quickStoryLabels, type StoryKind, type StoryScope } from './contract';
import { dateLabel, parseSeoul, seoulInput } from '@/lib/format';

const audiences: { key: StoryScope; label: string }[] = [
  { key: 'new', label: '새로운 친구' }, { key: 'met', label: '만났던 친구' }, { key: 'all', label: '모두' },
];
type Draft = StoryActivityDraft & {
  kind: StoryKind; scope?: StoryScope; text?: string; intensity?: number; expectedStoryId?: string; expectedVersion?: string;
  photo?: string | null;
};

function validNumber(value: string | undefined, min: number, max: number) {
  return !value || (/^\d+$/.test(value) && Number(value) >= min && Number(value) <= max);
}

export function StoryEditor({ uid, v7, preferred }: { uid: string; v7: boolean; preferred?: string }) {
  const { result, save } = useOwnStory(true, v7);
  const colors = useColors();
  const [draft, setDraft] = useState<Draft>();
  const [preview, setPreview] = useState(false);
  const [removeId, setRemoveId] = useState<string>();
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoError, setPhotoError] = useState<unknown>();
  const story = result.data?.story;
  const replacement = story && draft && story.kind !== draft.kind;
  const widening = v7 && story && !story.v7;
  const count = Array.from(draft?.text ?? '').length;
  const currentPhoto = draft?.kind === 'TEXT' && draft.photo === undefined && story?.kind === 'TEXT' && story.hasPhoto;
  const textReady = count <= 80 && Boolean(draft?.text?.trim() || draft?.photo || currentPhoto);
  const activityTime = parseSeoul(draft?.available ?? '');
  const structuredReady = Boolean(draft?.activity && activityTime && validNumber(draft.duration, 15, 480) &&
    validNumber(draft.budget, 0, 10000000));
  const update = (patch: Partial<Draft>) => {
    setDraft((current) => current && ({ ...current, ...patch }));
    setPreview(false);
  };
  const resetEditor = () => { setDraft(undefined); setPreview(false); setRemoveId(undefined); setPhotoError(undefined); };
  const publish = (body: Draft) => {
    save.mutate({ action: 'set', body: {
      kind: body.kind, scope: body.scope, text: body.text, intensity: body.intensity,
      expectedStoryId: body.expectedStoryId, expectedVersion: body.expectedVersion,
      ...(v7 ? {
        activity: body.activity, purpose: body.purpose, acceptsProposals: body.acceptsProposals, photo: body.photo,
        availableAt: parseSeoul(body.available ?? '') ?? undefined, durationMinutes: body.duration ? Number(body.duration) : undefined,
        budgetMax: body.budget ? Number(body.budget) : undefined,
      } : {}),
    } }, { onSuccess: resetEditor, onError: () => { void result.refetch(); } });
  };
  const choose = (kind: StoryKind) => {
    save.reset(); setPreview(false); setRemoveId(undefined); setPhotoError(undefined);
    const existing = story?.kind === kind ? story : undefined;
    const next: Draft = { kind, scope: widening ? undefined : story?.scope ?? result.data?.savedScope ?? undefined,
      expectedStoryId: story?.id, expectedVersion: story?.version ?? result.data?.savedVersion ?? undefined,
      text: existing?.text, intensity: existing?.intensity ?? undefined, activity: existing?.activity?.id,
      purpose: existing?.purpose ?? undefined, available: existing?.availableAt ? seoulInput(new Date(existing.availableAt)) : undefined,
      duration: existing?.durationMinutes?.toString(), budget: existing?.budgetMax?.toString(),
      acceptsProposals: existing?.acceptsProposals,
    };
    if (kind !== 'TEXT' && kind !== 'ACTIVITY_INTENT' && !story && next.scope) publish(next);
    else setDraft(next);
  };
  const pickPhoto = async () => {
    setPhotoError(undefined);
    setPhotoBusy(true);
    try {
      const photo = await chooseStoryPhoto();
      if (photo) update({ photo });
    } catch (error) { setPhotoError(error); }
    finally { setPhotoBusy(false); }
  };
  const quickKinds = v7 ? (['MEETING_INTENT', 'BORED_NOW', 'ACTIVITY_INTENT'] as const) : (['MEETING_INTENT', 'BORED_NOW'] as const);
  const quickButtons = quickKinds.map((kind) =>
    <Button key={kind} label={quickStoryLabels[kind]} icon={kind === 'BORED_NOW' ? 'zap' : kind === 'ACTIVITY_INTENT' ? 'calendar' : 'users'}
      variant={preferred === (kind === 'BORED_NOW' ? 'bored' : kind === 'ACTIVITY_INTENT' ? 'activity' : 'intent') ? 'primary' : 'secondary'}
      disabled={save.isPending} onPress={() => choose(kind)} />);
  return <Screen back pageWidth={620}>
    <Heading title="내 스토리" />
    {result.isPending ? <Skeleton /> : result.error ? <ErrorText error={result.error} retry={() => void result.refetch()} /> : <>
      {story && <Card>
        <T type="h3">현재 스토리</T>
        <StoryDetails story={story} target={uid} />
        <T type="small" color={colors.textSecondary}>{audiences.find(({ key }) => key === story.scope)?.label} · {dateLabel(story.expiresAt)}까지</T>
        {result.data?.canPost && <Row style={{ flexWrap: 'wrap' }}>
          <Button label="스토리 편집" compact variant="secondary" disabled={save.isPending} onPress={() => choose(story.kind)} />
          {!v7 && story.kind === 'TEXT' && <Button label="스토리로 만남 의사 초안 만들기" compact variant="ghost"
            onPress={() => router.push({ pathname: '/meeting-intent', params: { fromStory: 'yes' } })} />}
        </Row>}
        <Button label={removeId === story.version ? '이 스토리 삭제 확인' : '스토리 삭제'} variant="danger" compact busy={save.isPending}
          onPress={() => {
            if (removeId !== story.version) setRemoveId(story.version);
            else save.mutate({ action: 'clear', body: { expectedStoryId: story.id, expectedVersion: story.version } }, {
              onSuccess: resetEditor, onError: () => { void result.refetch(); },
            });
          }} />
      </Card>}
      {result.data?.v7Active ? <NavRow href={{ pathname: '/story', params: { v7: '1' } }}
        title="발견에서 공개 중인 스토리 관리" icon="message-circle" /> : !result.data?.canPost ? <Empty title="I 모드에서 스토리를 올릴 수 있어요" icon="message-circle">
        {story && <T>다시 I로 전환하면 남은 시간 동안 공개돼요.</T>}
      </Empty> : !draft ? <>
        <Button label="직접 작성하기" icon="edit-2" variant="secondary" disabled={save.isPending} onPress={() => choose('TEXT')} />
        {quickButtons}
      </> : <Card>
        <T type="h3" accessibilityRole="header">{draft.kind === 'TEXT' ? '직접 작성하기' : quickStoryLabels[draft.kind]}</T>
        {replacement && <T>게시하면 현재 스토리를 교체해요.</T>}
        {widening && <T>발견의 스토리 공개 범위를 새로 선택해 주세요.</T>}
        {draft.kind === 'TEXT' ? <>
          <Field label="지금 하고 싶은 말" multiline maxLength={160} value={draft.text ?? ''}
            onChangeText={(text) => update({ text })} placeholder="이번 주말에 전시 보러 갈 분?" />
          <T type="small" color={colors.textSecondary}>{count}/80자</T>
          {v7 && <>
            <Button label={draft.photo || currentPhoto ? '사진 바꾸기' : '일상 사진 선택'} icon="image" variant="secondary" compact
              busy={photoBusy} disabled={save.isPending} onPress={() => void pickPhoto()} />
            {draft.photo ? <StoryPhotoImage base64={draft.photo} /> : null}
            {currentPhoto && story && <StoryPhoto target={uid} storyId={story.id} version={story.version} />}
            {(Boolean(draft.photo) || currentPhoto) && <Button label="사진 빼기" variant="ghost" compact disabled={photoBusy}
              onPress={() => update({ photo: null })} />}
            <ErrorText error={photoError} />
          </>}
        </> : <>
          <T type="small" color={colors.textSecondary}>{draft.kind === 'BORED_NOW' ? '게시 후 2시간' : '게시 후 24시간'} 동안 공개해요.</T>
          {story?.kind === draft.kind && draft.kind !== 'ACTIVITY_INTENT' && <Row style={{ flexWrap: 'wrap' }}>
            {[1, 2, 3].map((level) => <Choice key={level} label={['시간 맞으면 만나요', '가까운 시일 내에 만나요', '지금도 만날 수 있어요'][level - 1]}
              active={draft.intensity === level} onPress={() => update({ intensity: level })} />)}
          </Row>}
        </>}
        {v7 && (draft.kind === 'TEXT' || draft.kind === 'ACTIVITY_INTENT') &&
          <StoryActivityFields uid={uid} value={draft} structured={draft.kind === 'ACTIVITY_INTENT'} onChange={update} />}
        <T type="h3">볼 수 있는 친구</T>
        <Row style={{ flexWrap: 'wrap' }}>{audiences.map(({ key, label }) =>
          <Choice key={key} active={draft.scope === key} label={label} onPress={() => setDraft({ ...draft, scope: key })} />)}</Row>
        {preview && <StoryBubble text={draft.text?.trim() || '일상 사진'} kind={draft.kind} />}
        {draft.kind === 'TEXT' && !preview
          ? <Button label="말풍선 미리보기" icon="eye" disabled={!textReady || photoBusy} onPress={() => setPreview(true)} />
          : <Button label={replacement ? '기존 스토리 교체하고 게시' : story ? '수정 저장' : '스토리 게시'}
            disabled={!draft.scope || (draft.kind === 'ACTIVITY_INTENT' && !structuredReady) || photoBusy}
            busy={save.isPending} onPress={() => publish(draft)} />}
        <Button label="작성 취소" variant="ghost" disabled={save.isPending || photoBusy} onPress={resetEditor} />
      </Card>}
      <NavRow href="/meeting-intent" title="상세 활동 의도 관리" icon="calendar" />
    </>}
    {save.isSuccess && <T accessibilityLiveRegion="polite">{save.variables.action === 'clear' ? '스토리를 삭제했어요.' : '스토리를 공개했어요.'}</T>}
    <ErrorText error={save.error} />
  </Screen>;
}
