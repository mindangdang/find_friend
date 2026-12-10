import { useSyncExternalStore, type RefObject, type ComponentRef } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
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

export function ChatComposer({ draft, input, reply, clearReply, onSend, busy }: {
  draft: ReturnType<typeof createChatDraft>; input: RefObject<ComponentRef<typeof TextInput> | null>; reply?: Message;
  clearReply: () => void; onSend: (text: string) => void; busy: boolean;
}) {
  const colors = useColors();
  const text = useSyncExternalStore(draft.subscribe, draft.read, draft.read);
  return <View style={{ gap: 4 }}>
    {reply && <Row style={{ paddingLeft: 9 }}><T numberOfLines={1} style={{ flex: 1 }} type="caption">답장 · {reply.text}</T>
      <Button label="취소" compact variant="ghost" onPress={() => clearReply()} /></Row>}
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
