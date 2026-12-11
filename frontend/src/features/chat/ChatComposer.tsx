import { useSyncExternalStore, type RefObject, type ComponentRef } from 'react';
import { ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { Button, Row, T, useColors } from '@/components/ui';
import type { Message } from '@/lib/types';

export function createChatDraft() {
  let text = '';
  const listeners = new Set<() => void>();
  return {
    read: () => text,
    hasText: () => Boolean(text.trim()),
    write(next: string) {
      if (next === text) return;
      text = next;
      listeners.forEach((listener) => listener());
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}

const followups = ['언제부터 시작하셨어요?', '어떤 점이 가장 재미있나요?', '초보자도 하기 괜찮나요?', '다음에 같이 해보는 건 어때요?'];

export function ChatComposer({ draft, input, reply, promptSelected, clearPrompt, clearReply, onSend, busy, friendGroup, feedback, onResize }: {
  draft: ReturnType<typeof createChatDraft>; input: RefObject<ComponentRef<typeof TextInput> | null>; reply?: Message;
  promptSelected: boolean; clearPrompt: () => void; clearReply: () => void; onSend: (text: string) => void; busy: boolean;
  friendGroup?: boolean; feedback?: string; onResize: (height: number) => void;
}) {
  const colors = useColors();
  const text = useSyncExternalStore(draft.subscribe, draft.read, draft.read);
  return <View style={{ gap: 4 }} onLayout={(event) => onResize(event.nativeEvent.layout.height)}>
    {feedback ? <T type="caption" accessibilityLiveRegion="polite">{feedback}</T> : null}
    {reply && <Row style={{ paddingLeft: 9 }}>
      <T numberOfLines={1} style={{ flex: 1 }} type="caption">{reply.name ? reply.name + '님에게 답장' : '답장'} · {reply.text}</T>
      <Button label="취소" compact variant="ghost" onPress={clearReply} />
    </Row>}
    {friendGroup && reply && !text.trim() && <ScrollView horizontal keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ gap: 4 }}>
      {followups.map((copy) => <Button key={copy} label={copy} compact variant="ghost"
        onPress={() => { draft.write(copy); input.current?.focus(); }} />)}
    </ScrollView>}
    {promptSelected && <Row style={{ paddingLeft: 9 }}>
      <T style={{ flex: 1 }} type="caption">대화 주제에 답하기</T>
      <Button label="취소" compact variant="ghost" onPress={clearPrompt} />
    </Row>}
    <Row style={{ alignItems: 'flex-end' }}>
      <TextInput ref={input} accessibilityLabel="그룹 메시지" placeholder="그룹에 메시지 보내기" placeholderTextColor={colors.textMuted}
        selectionColor={colors.selection} cursorColor={colors.textPrimary}
        value={text} onChangeText={draft.write} maxLength={1500} multiline style={{
          flex: 1, borderRadius: 15, borderColor: colors.borderStrong, borderWidth: StyleSheet.hairlineWidth, fontSize: 16,
          minHeight: 48, maxHeight: 105, paddingHorizontal: 10, paddingVertical: 11, color: colors.textPrimary, backgroundColor: colors.surface,
        }} />
      <Button label="보내기" icon="send" compact disabled={!text.trim()} busy={busy} onPress={() => onSend(text)} />
    </Row>
  </View>;
}
