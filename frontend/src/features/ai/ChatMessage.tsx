import { memo, useState, useSyncExternalStore } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Icon, Row, T, useColors } from '@/components/ui';
import { markdownBlocks, markdownInline } from './markdown';
import type { Turn } from './useAiConversation';

function Copy({ text, assistant }: { text: string; assistant: boolean }) {
  const colors = useColors();
  const [outcome, setOutcome] = useState<'copied' | 'failed'>();
  const onPress = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setOutcome('copied');
    } catch { setOutcome('failed'); }
  };
  return <Row style={styles.copyRow}>
    <Pressable accessibilityRole="button" accessibilityLabel={assistant ? 'AI 답변 복사' : '내 메시지 복사'}
      onPress={() => void onPress()} style={({ pressed }) => [styles.copy, pressed && styles.pressed]}>
      <Icon name={outcome === 'copied' ? 'check' : 'copy'} size={15} color={colors.textSecondary} />
      <T type="caption" color={colors.textSecondary} accessibilityLiveRegion="polite">{outcome === 'copied' ? '복사했어요' : '복사'}</T>
    </Pressable>
    {outcome === 'failed' && <T type="caption" color={colors.textSecondary} accessibilityRole="alert">문장을 선택해서 복사해 주세요.</T>}
  </Row>;
}

function Markdown({ text }: { text: string }) {
  const colors = useColors();
  return <View style={styles.blocks} testID="ai-answer-text">{markdownBlocks(text).map((block, index) => block.kind === 'code' ?
    <View key={index} style={[styles.codeBlock, { backgroundColor: colors.surfaceSubtle, borderColor: colors.border }]}>
      {Boolean(block.language) && <T type="caption" color={colors.textSecondary} style={styles.codeLanguage}>{block.language}</T>}
      <ScrollView horizontal keyboardShouldPersistTaps="handled">
        <T selectable style={[styles.monospace, styles.codeBody]}>{block.lines.join('\n')}</T>
      </ScrollView>
    </View> :
    <View key={index} style={block.kind === 'quote' ? [styles.quote, { borderColor: colors.borderStrong }] : undefined}>
      {block.lines.map((line, lineIndex) => <T key={lineIndex} selectable type={block.kind === 'heading' ? 'h3' : 'body'}
        accessibilityRole={block.kind === 'heading' ? 'header' : undefined}>{markdownInline(line).map((span, spanIndex) =>
          <Text key={spanIndex} style={span.kind === 'strong' ? styles.strong : span.kind === 'emphasis' ? styles.emphasis :
            span.kind === 'code' ? [styles.monospace, { backgroundColor: colors.surfaceSubtle }] : undefined}>{span.text}</Text>)}</T>)}
    </View>)}</View>;
}

function StreamingMessage({ part }: { part: Extract<Turn['reply'], { kind: 'streaming' }>['part'] }) {
  const text = useSyncExternalStore(part.subscribe, part.getText, () => '');
  return <>{text ? <Markdown text={text} /> : null}</>;
}

export const ChatMessage = memo(function ChatMessage({ turn }: { turn: Turn }) {
  const colors = useColors();
  const { question, reply } = turn;
  return <View style={styles.turn}>
    <View style={styles.question} testID="ai-message-user">
      <View style={[styles.userBubble, { backgroundColor: colors.surfaceSubtle, borderColor: colors.border }]}>
        <T selectable>{question}</T>
      </View>
      <Copy text={question} assistant={false} />
    </View>
    <View style={styles.reply} testID="ai-message-assistant">
      <Row style={styles.replyLabel}>
        <View style={[styles.avatar, { backgroundColor: colors.actionPrimary }]}
          accessibilityElementsHidden importantForAccessibility="no">
          <Icon name="message-circle" size={16} color={colors.actionForeground} />
        </View>
        <T type="small" style={styles.strong}>Find Friend AI</T>
      </Row>
      {reply.kind === 'streaming' ? <>
        <T type="caption" color={colors.textSecondary} accessibilityLiveRegion="polite">답변을 작성하고 있어요</T>
        <StreamingMessage part={reply.part} />
      </> : <>
        {Boolean(reply.text) && <><Markdown text={reply.text} /><Copy text={reply.text} assistant /></>}
        {reply.kind === 'stopped' && <T type="small" accessibilityLiveRegion="polite" color={colors.textSecondary}>
          답변을 중지했어요. 이 질문과 미완성 답변은 다음 대화에 사용하지 않아요.
        </T>}
        {reply.kind === 'failed' && <Row style={[styles.failure, { borderColor: colors.borderStrong, backgroundColor: colors.surface }]}>
          <Icon name="alert-circle" size={18} />
          <View style={styles.failureText}>
            <T accessibilityRole="alert" type="small">{reply.error ?? '답변을 받지 못했어요. 다시 시도해 주세요.'}</T>
            <T type="caption" color={colors.textSecondary}>이 질문과 미완성 답변은 다음 대화에 사용하지 않아요.</T>
          </View>
        </Row>}
      </>}
    </View>
  </View>;
});

const styles = StyleSheet.create({
  turn: { gap: 22 },
  question: { alignSelf: 'flex-end', alignItems: 'flex-end', maxWidth: '88%' },
  userBubble: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 19, borderBottomRightRadius: 6, paddingVertical: 12, paddingHorizontal: 16 },
  reply: { gap: 8, minWidth: 0 },
  replyLabel: { gap: 9, paddingBottom: 2 },
  avatar: { width: 32, height: 32, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  copyRow: { gap: 8, flexWrap: 'wrap' },
  copy: { minHeight: 48, paddingHorizontal: 6, alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 7, borderRadius: 8 },
  pressed: { opacity: 0.62 },
  blocks: { gap: 10, minWidth: 0 },
  codeBlock: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 11, overflow: 'hidden' },
  codeBody: { paddingHorizontal: 13, paddingBottom: 10, paddingTop: 10 },
  codeLanguage: { paddingHorizontal: 13, paddingTop: 8 },
  quote: { borderLeftWidth: 2, paddingLeft: 10 },
  monospace: { fontFamily: 'monospace' },
  strong: { fontWeight: '700' },
  emphasis: { fontStyle: 'italic' },
  failure: { alignItems: 'flex-start', borderWidth: StyleSheet.hairlineWidth, padding: 12, borderRadius: 12 },
  failureText: { gap: 3, flex: 1 },
});
