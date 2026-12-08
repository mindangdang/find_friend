import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ElementRef } from 'react';
import { Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import type { NativeScrollEvent, NativeSyntheticEvent, TextInputKeyPressEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { GlassSurface } from '@/components/glass';
import { Button, Icon, IconButton, Row, Screen, T, useColors } from '@/components/ui';
import { layout } from '@/design/tokens';
import { ChatMessage } from './ChatMessage';
import { messageLimit } from './protocol';
import { useAiConversation, useModelStatus } from './useAiConversation';

const starters = ['처음 만난 친구에게 어떤 질문을 하면 좋을까요?', '친구에게 산책을 제안하는 문장을 써 주세요.'];
const bottomThreshold = 72;

function ModelStatus({ status, refresh }: ReturnType<typeof useModelStatus>) {
  const colors = useColors();
  const label = status === 'ready' ? '로컬 모델 연결됨' : status === 'checking' ? '로컬 모델 연결 확인 중' : '로컬 모델 연결 안 됨';
  return <Row style={styles.modelRow}>
    <Icon name={status === 'ready' ? 'check-circle' : status === 'checking' ? 'clock' : 'alert-circle'} size={14} color={colors.textSecondary} />
    <T type="caption" color={colors.textSecondary} accessibilityLiveRegion="polite">{label}</T>
    {status === 'offline' && <Pressable accessibilityRole="button" accessibilityLabel="연결 다시 확인" onPress={refresh} style={styles.refresh}>
      <T type="caption" style={styles.underlined}>연결 다시 확인</T>
    </Pressable>}
  </Row>;
}

function Intro({ choose }: { choose: (question: string) => void }) {
  const colors = useColors();
  return <View style={styles.intro}>
    <T type="hero" accessibilityRole="header">무엇이든 물어보세요.</T>
    <T color={colors.textSecondary} style={styles.introCopy}>
      이 컴퓨터의 Gemma와 대화해요. 실시간 검색이나 위치 분석, 최신 트렌드 조회는 지원하지 않아요.
    </T>
    <View style={styles.starters}>
      {starters.map((question) => <Pressable key={question} accessibilityRole="button" accessibilityLabel={question}
        onPress={() => choose(question)} style={({ pressed }) => [styles.starter, { backgroundColor: colors.surface, borderColor: colors.border },
          pressed && styles.pressed]}>
        <T type="small" style={styles.grow}>{question}</T>
        <Icon name="arrow-up-right" size={17} color={colors.textSecondary} />
      </Pressable>)}
    </View>
  </View>;
}

function useKeyboardInset() {
  const [inset, setInset] = useState(0);
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const update = () => setInset(viewport.scale === 1 ? Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop) : 0);
    viewport.addEventListener('resize', update);
    viewport.addEventListener('scroll', update);
    update();
    return () => { viewport.removeEventListener('resize', update); viewport.removeEventListener('scroll', update); };
  }, []);
  return inset;
}

export function AiChat({ origin, uid }: { origin: string; uid: string }) {
  const colors = useColors();
  const safe = useSafeAreaInsets();
  const keyboardInset = useKeyboardInset();
  const connection = useModelStatus(origin, uid);
  const { turns, atLimit, generating, submit, stop, reset } = useAiConversation(origin, uid);
  const [draft, setDraft] = useState('');
  const [dockHeight, setDockHeight] = useState(80);
  const [away, setAway] = useState(false);
  const input = useRef<ElementRef<typeof TextInput>>(null);
  const scroll = useRef<ElementRef<typeof ScrollView>>(null);
  const following = useRef(true);
  const pendingScroll = useRef<number | null>(null);
  const last = turns.at(-1);
  const dockBottom = Math.max(14, safe.bottom) + keyboardInset;
  const jump = useCallback(() => {
    following.current = true;
    setAway(false);
    scroll.current?.scrollToEnd({ animated: false });
  }, []);
  const follow = useCallback(() => {
    if (!following.current || pendingScroll.current !== null) return;
    pendingScroll.current = requestAnimationFrame(() => {
      pendingScroll.current = null;
      if (following.current) scroll.current?.scrollToEnd({ animated: false });
    });
  }, []);
  useEffect(() => () => { if (pendingScroll.current !== null) cancelAnimationFrame(pendingScroll.current); }, []);
  const scrolled = ({ nativeEvent: { contentSize, layoutMeasurement, contentOffset } }: NativeSyntheticEvent<NativeScrollEvent>) => {
    const atBottom = contentSize.height - layoutMeasurement.height - contentOffset.y <= bottomThreshold;
    if (atBottom === following.current) return;
    following.current = atBottom;
    setAway(!atBottom);
  };
  const send = () => {
    if (connection.status !== 'ready' || generating || atLimit || !submit(draft)) return;
    setDraft('');
    jump();
  };
  const keyDown = (event: TextInputKeyPressEvent) => {
    const key = event.nativeEvent as TextInputKeyPressEvent['nativeEvent'] & Pick<KeyboardEvent, 'shiftKey' | 'isComposing' | 'keyCode'>;
    if (key.key !== 'Enter' || key.shiftKey || key.isComposing || key.keyCode === 229) return;
    event.preventDefault();
    send();
  };
  const newConversation = () => {
    reset();
    setDraft('');
    jump();
    input.current?.focus();
  };
  return <Screen header={false} scroll={false} tabbed={false}>
    <View style={[styles.shell, { paddingTop: safe.top }]}>
      <View style={[styles.header, { borderColor: colors.border, backgroundColor: colors.background }]}>
        <Row style={styles.headerRow}>
          <IconButton name="arrow-left" label="뒤로 가기" onPress={() => router.canGoBack() ? router.back() : router.replace('/activities')} />
          <View style={styles.grow}>
            <T type="h3" accessibilityRole="header">Find Friend AI</T>
            <ModelStatus {...connection} />
          </View>
          <Button label="새 대화" variant="ghost" icon="plus" compact onPress={newConversation}
            disabled={!turns.length && !draft} />
        </Row>
      </View>
      <ScrollView ref={scroll} style={styles.scroll} accessibilityLabel="AI 대화" testID="ai-conversation" tabIndex={0}
        keyboardShouldPersistTaps="handled" scrollEventThrottle={16} onScroll={scrolled} onContentSizeChange={follow} onLayout={follow}
        contentContainerStyle={[styles.history, { paddingBottom: dockHeight + dockBottom + 22 }]}>
        {connection.status === 'offline' && <Row style={[styles.notice, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <Icon name="alert-circle" size={18} />
          <T style={styles.grow} type="small" accessibilityRole="alert">로컬 AI 서버와 모델을 실행하고 연결을 다시 확인해 주세요.</T>
        </Row>}
        {turns.length ? turns.map((turn) => <ChatMessage key={turn.id} turn={turn} />) :
          <Intro choose={(question) => { setDraft(question); input.current?.focus(); }} />}
        {last && (last.reply.kind === 'stopped' || last.reply.kind === 'failed') && <Button label="응답 다시 시도" icon="refresh-cw"
          variant="secondary" disabled={connection.status !== 'ready'} onPress={() => { if (submit(last.question, last.id)) jump(); }} />}
        {atLimit && <T accessibilityRole="alert" type="small">대화가 길어졌어요. 계속 질문하려면 새 대화를 시작해 주세요.</T>}
      </ScrollView>
      <View pointerEvents="box-none" style={[styles.dockArea, { bottom: dockBottom }]}
        onLayout={({ nativeEvent }) => setDockHeight(nativeEvent.layout.height)}>
        {away && turns.length > 0 && <View style={styles.jump}><Button icon="arrow-down" label="최신 메시지" variant="secondary" compact onPress={jump} /></View>}
        <GlassSurface style={styles.composer}>
          <Row style={styles.inputRow}>
            <TextInput ref={input} accessibilityLabel="메시지 입력" placeholder="메시지를 입력하세요" placeholderTextColor={colors.textMuted}
              value={draft} onChangeText={setDraft} autoComplete="off" selectionColor={colors.selection}
              maxLength={messageLimit} multiline numberOfLines={2} onKeyPress={keyDown} style={[styles.input, { color: colors.textPrimary }]} />
            {generating ? <Button label="응답 중지" icon="square" compact onPress={stop} /> :
              <Button label="메시지 보내기" icon="arrow-up" compact onPress={send}
                disabled={!draft.trim() || atLimit || connection.status !== 'ready'} />}
          </Row>
          {draft.length === messageLimit && <T type="caption" accessibilityLiveRegion="polite" color={colors.textSecondary}>
            한 번에 {messageLimit.toLocaleString('ko-KR')}자까지 보낼 수 있어요.
          </T>}
        </GlassSurface>
      </View>
    </View>
  </Screen>;
}

const styles = StyleSheet.create({
  shell: { flex: 1, minHeight: 0 },
  header: { borderBottomWidth: StyleSheet.hairlineWidth, zIndex: 1 },
  headerRow: { width: '100%', maxWidth: layout.maxWidth, alignSelf: 'center', paddingLeft: 5, paddingRight: 14,
    paddingVertical: 7, minHeight: 68, gap: 5 },
  grow: { flex: 1, minWidth: 0 },
  modelRow: { gap: 5, minHeight: 22, flexWrap: 'wrap' },
  refresh: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 2, borderRadius: 4 },
  underlined: { textDecorationLine: 'underline' },
  scroll: { flex: 1, minHeight: 0 },
  history: { width: '100%', maxWidth: 680, alignSelf: 'center', paddingHorizontal: layout.gutter, paddingTop: 24, gap: 23 },
  intro: { gap: 10, paddingVertical: 32 },
  introCopy: { maxWidth: 390 },
  starters: { marginTop: 14, gap: 8, maxWidth: 420 },
  starter: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 8,
    minHeight: 49, borderWidth: StyleSheet.hairlineWidth, borderRadius: 13 },
  pressed: { opacity: 0.68 },
  notice: { minHeight: 48, padding: 12, borderWidth: StyleSheet.hairlineWidth, borderRadius: 12, alignItems: 'flex-start' },
  dockArea: { position: 'absolute', left: 14, right: 14, alignItems: 'center', gap: 8, zIndex: 2 },
  jump: { alignSelf: 'center' },
  composer: { width: '100%', maxWidth: 652, padding: 7, gap: 5 },
  inputRow: { alignItems: 'flex-end', gap: 6 },
  input: { flex: 1, minWidth: 0, minHeight: 48, maxHeight: 120, paddingHorizontal: 9, paddingVertical: 12, borderRadius: 20,
    fontFamily: 'Apple SD Gothic Neo, Noto Sans KR, system-ui, sans-serif', fontSize: 16, lineHeight: 22, textAlignVertical: 'center' },
});
