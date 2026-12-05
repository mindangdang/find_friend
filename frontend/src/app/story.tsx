import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Button, Card, Choice, Empty, ErrorText, Field, Heading, NavRow, Row, Screen, Skeleton, T, useColors } from '@/components/ui';
import { useOwnStory } from '@/features/social-stories/api';
import { StoryBubble } from '@/features/social-stories/StoryPreview';
import { quickStoryLabels, type StoryKind, type StoryScope } from '@/features/social-stories/contract';
import { useApp } from '@/lib/api';
import { dateLabel } from '@/lib/format';

const audiences: { key: StoryScope; label: string }[] = [
  { key: 'new', label: '새로운 친구' }, { key: 'met', label: '만났던 친구' }, { key: 'all', label: '모두' },
];
type Draft = { kind: StoryKind; scope?: StoryScope; text?: string; intensity?: number; expectedStoryId?: string; expectedVersion?: string };

export default function StoryScreen() {
  const uid = useApp((state) => state.uid);
  return <StoryEditor key={uid} />;
}

function StoryEditor() {
  const { kind: preferred } = useLocalSearchParams<{ kind?: string }>();
  const { result, save } = useOwnStory();
  const colors = useColors();
  const [draft, setDraft] = useState<Draft>();
  const [preview, setPreview] = useState(false);
  const [removeId, setRemoveId] = useState<string>();
  const story = result.data?.story;
  const replacement = story && draft && story.kind !== draft.kind;
  const count = Array.from(draft?.text ?? '').length;
  const publish = (body: Draft) => {
    save.mutate({ action: 'set', body }, {
      onSuccess: () => { setDraft(undefined); setPreview(false); setRemoveId(undefined); },
      onError: () => { void result.refetch(); },
    });
  };
  const choose = (kind: StoryKind) => {
    save.reset(); setPreview(false); setRemoveId(undefined);
    const existing = story?.kind === kind ? story : undefined;
    const next: Draft = { kind, scope: story?.scope ?? result.data?.savedScope ?? undefined, expectedStoryId: story?.id,
      expectedVersion: story?.version, text: existing?.text, intensity: existing?.intensity ?? undefined };
    if (kind !== 'TEXT' && !story && next.scope) publish(next);
    else setDraft(next);
  };
  const quickButtons = (['MEETING_INTENT', 'BORED_NOW'] as const).map((kind) =>
    <Button key={kind} label={quickStoryLabels[kind]} icon={kind === 'BORED_NOW' ? 'zap' : 'users'}
      variant={preferred === (kind === 'BORED_NOW' ? 'bored' : 'intent') ? 'primary' : 'secondary'}
      disabled={save.isPending} onPress={() => choose(kind)} />);
  return <Screen back pageWidth={620}>
    <Heading title="내 스토리" />
    {result.isPending ? <Skeleton /> : result.error ? <ErrorText error={result.error} retry={() => void result.refetch()} /> : <>
      {story && <Card>
        <T type="h3">현재 스토리</T>
        <StoryBubble text={story.text} kind={story.kind} />
        <T type="small" color={colors.textSecondary}>{audiences.find(({ key }) => key === story.scope)?.label} · {dateLabel(story.expiresAt)}까지</T>
        {result.data?.canPost && <Row style={{ flexWrap: 'wrap' }}>
          <Button label="스토리 편집" compact variant="secondary" disabled={save.isPending} onPress={() => choose(story.kind)} />
          {story.kind === 'TEXT' && <Button label="스토리로 만남 의사 초안 만들기" compact variant="ghost"
            onPress={() => router.push({ pathname: '/meeting-intent', params: { fromStory: 'yes' } })} />}
        </Row>}
        <Button label={removeId === story.version ? '이 스토리 삭제 확인' : '스토리 삭제'} variant="danger" compact busy={save.isPending}
          onPress={() => {
            if (removeId !== story.version) setRemoveId(story.version);
            else save.mutate({ action: 'clear', body: { expectedStoryId: story.id, expectedVersion: story.version } }, {
              onSuccess: () => { setDraft(undefined); setPreview(false); setRemoveId(undefined); },
              onError: () => { void result.refetch(); },
            });
          }} />
      </Card>}
      {!result.data?.canPost ? <Empty title="I 모드에서 스토리를 올릴 수 있어요" icon="message-circle">
        {story && <T>다시 I로 전환하면 남은 시간 동안 공개돼요.</T>}
      </Empty> : !draft ? <>
        <Button label="직접 작성하기" icon="edit-2" variant="secondary" disabled={save.isPending} onPress={() => choose('TEXT')} />
        {quickButtons}
      </> : <Card>
        <T type="h3" accessibilityRole="header">{draft.kind === 'TEXT' ? '직접 작성하기' : quickStoryLabels[draft.kind]}</T>
        {replacement && <T>게시하면 현재 스토리를 교체해요.</T>}
        {draft.kind === 'TEXT' ? <>
          <Field label="지금 하고 싶은 말" multiline maxLength={160} value={draft.text ?? ''}
            onChangeText={(text) => { setDraft({ ...draft, text }); setPreview(false); }} placeholder="이번 주말에 전시 보러 갈 분?" />
          <T type="small" color={colors.textSecondary}>{count}/80자</T>
        </> : <>
          <T type="small" color={colors.textSecondary}>{draft.kind === 'BORED_NOW' ? '게시 후 2시간' : '게시 후 24시간'} 동안 공개해요.</T>
          {story?.kind === draft.kind && <Row style={{ flexWrap: 'wrap' }}>
            {[1, 2, 3].map((level) => <Choice key={level} label={['시간 맞으면 만나요', '가까운 시일 내에 만나요', '지금도 만날 수 있어요'][level - 1]}
              active={draft.intensity === level} onPress={() => setDraft({ ...draft, intensity: level })} />)}
          </Row>}
        </>}
        <T type="h3">볼 수 있는 친구</T>
        <Row style={{ flexWrap: 'wrap' }}>{audiences.map(({ key, label }) =>
          <Choice key={key} active={draft.scope === key} label={label} onPress={() => setDraft({ ...draft, scope: key })} />)}</Row>
        {preview && <StoryBubble text={draft.text?.trim() ?? ''} kind={draft.kind} />}
        {draft.kind === 'TEXT' && !preview
          ? <Button label="말풍선 미리보기" icon="eye" disabled={!draft.text?.trim() || count > 80} onPress={() => setPreview(true)} />
          : <Button label={replacement ? '기존 스토리 교체하고 게시' : story ? '수정 저장' : '스토리 게시'} disabled={!draft.scope}
            busy={save.isPending} onPress={() => publish(draft)} />}
        <Button label="작성 취소" variant="ghost" disabled={save.isPending} onPress={() => { setDraft(undefined); setPreview(false); }} />
      </Card>}
      <NavRow href="/meeting-intent" title="상세 활동 의도 관리" icon="calendar" />
    </>}
    {save.isSuccess && <T accessibilityLiveRegion="polite">{save.variables.action === 'clear' ? '스토리를 삭제했어요.' : '스토리를 공개했어요.'}</T>}
    <ErrorText error={save.error} />
  </Screen>;
}
