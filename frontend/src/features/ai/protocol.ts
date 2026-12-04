import { z } from 'zod';

export const messageLimit = 8192;
export const historyLimit = 63;

export type AiMessage = { role: 'user' | 'assistant'; content: string };

const eventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('delta'), text: z.string() }),
  z.object({ type: z.literal('done') }),
  z.object({ type: z.literal('error'), message: z.string().max(240) }),
]);
const statusSchema = z.object({ ready: z.boolean() });

const loopback = /^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?\/?(?![\s\S])/i;
const maxEventLength = 65_536;
const invalidStream = '응답을 끝까지 받지 못했어요. 다시 시도해 주세요.';

export function resolveLocalAiOrigin(endpoint: string | undefined, webOrigin: string | undefined) {
  if (!endpoint || !webOrigin || !loopback.test(endpoint) || !loopback.test(webOrigin)) return null;
  try { return new URL(endpoint).origin; }
  catch { return null; }
}

export function readAiEvents(buffer: string) {
  const events: z.infer<typeof eventSchema>[] = [];
  let cursor = 0;
  for (const match of buffer.matchAll(/\r?\n\r?\n/g)) {
    if (match.index - cursor > maxEventLength) throw new Error(invalidStream);
    const frame = buffer.slice(cursor, match.index);
    cursor = match.index + match[0].length;
    const payload = frame.split(/\r?\n/).filter((line) => /^data(?::|$)/.test(line))
      .map((line) => line.replace(/^data:? ?/, '')).join('\n');
    if (!payload) continue;
    try { events.push(eventSchema.parse(JSON.parse(payload))); }
    catch { throw new Error(invalidStream); }
  }
  const remainder = buffer.slice(cursor);
  if (remainder.length > maxEventLength) throw new Error(invalidStream);
  return { events, remainder };
}

function aiRequest(origin: string, token: string, path: 'status' | 'chat', signal: AbortSignal, messages?: AiMessage[]) {
  return fetch(`${origin}/api/v1/ai/${path}`, {
    method: messages ? 'POST' : 'GET', body: messages ? JSON.stringify({ messages }) : undefined,
    headers: messages ? { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } : { Authorization: `Bearer ${token}` },
    signal, cache: 'no-store', credentials: 'omit', redirect: 'error',
  });
}

function requestError(status: number) {
  switch (status) {
    case 401: return '로그인 세션이 만료됐어요. 다시 로그인해 주세요.';
    case 403: return '현재 웹 주소에서는 로컬 AI를 사용할 수 없어요.';
    case 413: return '대화가 너무 길어요. 더 짧게 질문하거나 새 대화를 시작해 주세요.';
    case 429: return 'AI가 다른 질문에 답하고 있어요. 잠시 후 다시 시도해 주세요.';
    case 504: return '응답 시간이 초과됐어요. 다시 시도해 주세요.';
    default: return '로컬 AI에 연결하지 못했어요. 연결을 확인한 뒤 다시 시도해 주세요.';
  }
}

export async function getAiStatus(origin: string, token: string, signal: AbortSignal) {
  const response = await aiRequest(origin, token, 'status', signal);
  if (!response.ok) return false;
  return statusSchema.parse(await response.json()).ready;
}

export async function streamAiReply(origin: string, token: string, messages: AiMessage[], signal: AbortSignal,
  onDelta: (text: string) => void) {
  const response = await aiRequest(origin, token, 'chat', signal, messages).catch(() => { throw new Error(requestError(0)); });
  if (!response.ok) throw new Error(requestError(response.status));
  if (!response.body || !response.headers.get('content-type')?.startsWith('text/event-stream')) throw new Error(invalidStream);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let remainder = '';
  let hasText = false;
  try {
    for (;;) {
      const { done, value } = await reader.read().catch(() => { throw new Error(invalidStream); });
      if (done) throw new Error(invalidStream);
      const parsed = readAiEvents(remainder + decoder.decode(value, { stream: true }));
      remainder = parsed.remainder;
      for (const event of parsed.events) {
        if (event.type === 'error') throw new Error(event.message || invalidStream);
        if (event.type === 'done') {
          if (!hasText) throw new Error('AI가 빈 답변을 보냈어요. 다시 시도해 주세요.');
          return;
        }
        hasText ||= Boolean(event.text.trim());
        onDelta(event.text);
      }
    }
  } finally {
    void reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
