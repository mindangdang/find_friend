import { router } from 'expo-router';
import { useState } from 'react';
import { Button, Card, Choice, Empty, ErrorText, Field, Heading, Row, Screen, Skeleton, T, useColors } from '@/components/ui';
import { useOwnStory } from '@/features/social-stories/api';
import { StoryBubble } from '@/features/social-stories/StoryPreview';
import type { StoryScope } from '@/features/social-stories/contract';
import { dateLabel } from '@/lib/format';

const audiences: { key: StoryScope; label: string }[] = [
  { key: 'new', label: '새로운 친구' }, { key: 'met', label: '만났던 친구' }, { key: 'all', label: '모두' },
];

export default function StoryScreen() {
  const { result, save } = useOwnStory();
  const colors = useColors();
  const [draft, setDraft] = useState<{ text: string; scope: StoryScope }>();
  const [preview, setPreview] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const story = result.data?.story;
  const current = draft ?? { text: story?.text ?? '', scope: story?.scope ?? 'all' };
  const count = Array.from(current.text).length;
  return <Screen back>
    <Heading title="내 스토리" subtitle="오늘 하고 싶은 말을 지도와 프로필에 24시간 동안 보여 주세요." />
    {result.isPending ? <Skeleton /> : result.error ?
      <ErrorText error={result.error} retry={() => void result.refetch()} /> : !result.data?.canPost ?
      <Empty title="I 모드에서 스토리를 올릴 수 있어요" icon="message-circle">
        {story && <T>다시 I로 전환하면 {dateLabel(story.expiresAt)}까지 공개해요.</T>}
      </Empty> : <Card>
        <Field label="지금 하고 싶은 말" accessibilityLabel="지금 하고 싶은 말" multiline maxLength={200} value={current.text}
          onChangeText={(text) => { setDraft({ ...current, text }); setPreview(false); }}
          placeholder="이번 주말에 전시 보러 갈 분?" />
        <T type="small" color={colors.textSecondary}>{count}/80자</T>
        <T type="h3">볼 수 있는 친구</T>
        <Row style={{ flexWrap: 'wrap' }}>{audiences.map(({ key, label }) =>
          <Choice key={key} active={current.scope === key} label={label} onPress={() => setDraft({ ...current, scope: key })} />)}</Row>
        {story && <T type="small" color={colors.textSecondary}>{dateLabel(story.expiresAt)}까지 공개돼요. 수정해도 시간이 연장되지 않아요.</T>}
        {preview ? <>
          <T type="h3">말풍선 미리보기</T>
          <StoryBubble text={current.text.trim()} />
          <Button label={story ? '수정 저장' : '스토리 게시'} busy={save.isPending} onPress={() =>
            save.mutate({ action: 'set', body: current }, { onSuccess: () => { setDraft(undefined); setPreview(false); } })} />
        </> : <Button label="말풍선 미리보기" icon="eye" disabled={!current.text.trim() || count > 80} onPress={() => setPreview(true)} />}
      </Card>}
    {story && result.data?.canPost && <Button label="스토리로 만남 의사 초안 만들기" variant="secondary"
      onPress={() => router.push({ pathname: '/meeting-intent', params: { fromStory: 'yes' } })} />}
    {story && <Button label={confirm ? '이 스토리 삭제 확인' : '스토리 삭제'} variant="danger" busy={save.isPending}
      onPress={() => confirm ? save.mutate({ action: 'clear' }, { onSuccess: () => {
        setDraft(undefined); setPreview(false); setConfirm(false);
      } }) : setConfirm(true)} />}
    {save.isSuccess && <T accessibilityLiveRegion="polite">{save.variables.action === 'clear' ? '스토리를 삭제했어요.' : '스토리를 공개했어요.'}</T>}
    <ErrorText error={save.error} />
  </Screen>;
}
