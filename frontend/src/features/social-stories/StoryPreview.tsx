import { useState } from 'react';
import { View } from 'react-native';
import { Button, Choice, ErrorText, Icon, Row, T, useColors } from '@/components/ui';
import { reportStory } from './api';
import type { Story, StoryKind } from './contract';

const reasons = ['스팸', '성희롱', '개인정보 침해', '괴롭힘 및 기타'];

export function StoryBubble({ text, kind = 'TEXT' }: { text: string; kind?: StoryKind }) {
  const colors = useColors();
  return <View style={{ backgroundColor: colors.surfaceSubtle, borderColor: kind === 'BORED_NOW' ? colors.actionPrimary : colors.border, borderWidth: 1, padding: 12, borderRadius: 16 }}>
    <Row style={{ gap: 8 }}>
      {kind !== 'TEXT' && <Icon name={kind === 'BORED_NOW' ? 'zap' : 'users'} size={16} />}
      <T style={{ flex: 1 }}>{text}</T>
    </Row>
  </View>;
}

export function StoryPreview({ story, target }: { story: Story; target: string }) {
  const [reason, setReason] = useState<string>();
  const [open, setOpen] = useState(false);
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  async function submit() {
    if (!reason) return;
    setBusy(true);
    setError(undefined);
    try { await reportStory(target, story.id, reason); setSent(true); setOpen(false); }
    catch (failure) { setError(failure); }
    finally { setBusy(false); }
  }
  return <>
    <T type="h3">지금 한마디</T>
    <StoryBubble text={story.text} kind={story.kind} />
    {sent ? <T type="caption" accessibilityLiveRegion="polite">신고를 접수했어요.</T> :
      <Button label={open ? '신고 취소' : '스토리 신고'} variant="ghost" compact icon="flag"
        onPress={() => setOpen((value) => !value)} />}
    {open && <>
      <Row style={{ flexWrap: 'wrap' }}>{reasons.map((item) =>
        <Choice key={item} label={item} active={item === reason} onPress={() => setReason(item)} />)}</Row>
      <Button label="신고 보내기" variant="danger" disabled={!reason} busy={busy} onPress={() => void submit()} />
      <ErrorText error={error} />
    </>}
  </>;
}
