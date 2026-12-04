import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase, useApp } from '@/lib/api';
import { getAiStatus, historyLimit, messageLimit, streamAiReply, type AiMessage } from './protocol';

type ActivePart = ReturnType<typeof createReply>;
type PendingReply = { id: number; controller: AbortController; part: ActivePart };
type Result = { kind: 'complete' | 'stopped' | 'failed'; text: string; error?: string };
export type Turn = { id: number; question: string; reply: { kind: 'streaming'; part: ActivePart } | Result };

async function accountToken(uid: string) {
  const { data: { session }, error } = await supabase.auth.getSession();
  if (error || !session || session.user.id !== uid || useApp.getState().uid !== uid) {
    throw new Error('로그인 세션을 확인할 수 없어요. 다시 로그인해 주세요.');
  }
  return session.access_token;
}

function createReply() {
  let text = '';
  let frame: number | null = null;
  const listeners = new Set<() => void>();
  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    getText: () => text,
    append(chunk: string) {
      text += chunk;
      frame ??= requestAnimationFrame(() => {
        frame = null;
        listeners.forEach((listener) => listener());
      });
    },
    close() {
      if (frame !== null) cancelAnimationFrame(frame);
      frame = null;
      listeners.clear();
    },
  };
}

export function useModelStatus(origin: string, uid: string) {
  const [status, setStatus] = useState<'checking' | 'ready' | 'offline'>('checking');
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let alive = true;
    let running: AbortController | null = null;
    const check = async () => {
      if (running || useApp.getState().uid !== uid) return;
      const controller = new AbortController();
      running = controller;
      const timeout = setTimeout(() => controller.abort(), 5_000);
      let available = false;
      try {
        const token = await accountToken(uid);
        available = await getAiStatus(origin, token, controller.signal);
      } catch { /* Render the disconnected state. */ }
      finally {
        clearTimeout(timeout);
        running = null;
        if (alive && useApp.getState().uid === uid) setStatus(available ? 'ready' : 'offline');
      }
    };
    const cancel = () => running?.abort();
    const unsubscribe = useApp.subscribe(({ uid: active }) => { if (active !== uid) cancel(); });
    const interval = setInterval(() => { if (!document.hidden) void check(); }, 12_000);
    const focus = () => void check();
    window.addEventListener('focus', focus);
    void check();
    return () => {
      alive = false;
      cancel();
      unsubscribe();
      clearInterval(interval);
      window.removeEventListener('focus', focus);
    };
  }, [origin, revision, uid]);
  return { status, refresh: () => { setStatus('checking'); setRevision((value) => value + 1); } };
}

export function useAiConversation(origin: string, uid: string) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const sequence = useRef(0);
  const request = useRef<PendingReply | null>(null);
  const cancel = useCallback(() => {
    const current = request.current;
    request.current = null;
    current?.controller.abort();
    current?.part.close();
    return current;
  }, []);
  useEffect(() => {
    const unsubscribe = useApp.subscribe(({ uid: active }) => {
      if (active !== uid) cancel();
    });
    return () => { cancel(); unsubscribe(); };
  }, [cancel, uid]);

  const finish = (current: PendingReply, kind: Result['kind'], error?: string) => {
    if (request.current !== current) return;
    if (useApp.getState().uid !== uid) { cancel(); return; }
    const text = current.part.getText();
    cancel();
    setTurns((value) => value.map((turn) => turn.id === current.id ? { ...turn, reply: { kind, text, error } } : turn));
  };
  const submit = (message: string, retryId?: number) => {
    const question = message.trim();
    const messages: AiMessage[] = turns.flatMap(({ question, reply }) => reply.kind === 'complete' ?
      [{ role: 'user', content: question }, { role: 'assistant', content: reply.text }] : []);
    if (!question || question.length > messageLimit || messages.length >= historyLimit || (turns.length >= historyLimit && !retryId) ||
      request.current || useApp.getState().uid !== uid) return false;
    const id = retryId ?? ++sequence.current;
    const part = createReply();
    const controller = new AbortController();
    const turn: Turn = { id, question, reply: { kind: 'streaming', part } };
    const current: PendingReply = { id, part, controller };
    request.current = current;
    setTurns((value) => retryId ? value.map((item) => item.id === retryId ? turn : item) : [...value, turn]);
    messages.push({ role: 'user', content: question });
    void (async () => {
      try {
        const token = await accountToken(uid);
        if (controller.signal.aborted) return;
        await streamAiReply(origin, token, messages, controller.signal, part.append);
        finish(current, 'complete');
      } catch (error) {
        if (!controller.signal.aborted) finish(current, 'failed', error instanceof Error ? error.message : undefined);
      }
    })();
    return true;
  };
  const last = turns.at(-1);
  const atLimit = turns.length >= historyLimit || turns.filter(({ reply }) => reply.kind === 'complete').length * 2 >= historyLimit;
  return {
    turns, atLimit, generating: last?.reply.kind === 'streaming', submit,
    stop: () => { if (request.current) finish(request.current, 'stopped'); },
    reset: () => { cancel(); setTurns([]); },
  };
}
