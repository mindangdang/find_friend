import { execFileSync } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import { loadBackendEnvironment, modelAlias, modelApiKey, modelStatus } from './model.mjs';

loadBackendEnvironment();
const status = await modelStatus();
if (status.health !== 'ready') throw new Error('먼저 npm run ai:start를 실행해 주세요.');
const url = `${status.origin}/v1/chat/completions`;
const key = modelApiKey({ managed: true });
const system = { role: 'system', content: '한국어로 자연스럽게 답하세요.' };
const question = { role: 'user', content: '우리 산책 모임 이름을 은하수라고 정했어. 모임에서 첫 인사로 쓸 문장 세 개를 짧게 만들어 줘.' };
const rounded = (value) => Math.round(value * 100) / 100;

async function request(messages, { maxTokens = 96, cancelAfter = Infinity } = {}) {
  const clock = performance.now();
  const elapsed = () => rounded(performance.now() - clock);
  const controller = new AbortController();
  const response = await fetch(url, {
    method: 'POST', redirect: 'error', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(120_000)]),
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({ model: modelAlias, messages, max_tokens: maxTokens, seed: 42, stream: true,
      stream_options: { include_usage: true }, temperature: 0.4, cache_prompt: false }),
  });
  if (!response.ok) throw new Error(`llama.cpp 요청 실패: HTTP ${response.status}`);
  let output = '';
  let buffer = '';
  let deltas = 0;
  let firstTokenMs;
  let timings;
  let usage;
  for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
    const lines = (buffer + chunk).split('\n');
    buffer = lines.pop();
    for (const line of lines) {
      if (!line.startsWith('data: ')) continue;
      if (line.slice(6).trim() === '[DONE]') continue;
      const event = JSON.parse(line.slice(6));
      if (event.error) throw new Error('llama.cpp 스트림에서 오류를 반환했습니다.');
      const content = event.choices[0]?.delta?.content;
      if (content) {
        firstTokenMs ??= elapsed();
        output += content;
        deltas++;
        if (deltas === cancelAfter) {
          controller.abort();
          return { firstTokenMs, totalMs: elapsed(), deltas, cancelled: true };
        }
      }
      timings = event.timings ?? timings;
      usage = event.usage ?? usage;
    }
  }
  if (!deltas) throw new Error('모델에서 텍스트 응답을 받지 못했습니다.');
  return {
    firstTokenMs, totalMs: elapsed(), deltas, inputTokens: usage?.prompt_tokens,
    outputTokens: usage?.completion_tokens,
    promptTokensPerSecond: timings && rounded(timings.prompt_per_second),
    generationTokensPerSecond: timings && rounded(timings.predicted_per_second),
    output,
  };
}

function residentMiB() {
  return rounded(Number(execFileSync('ps', ['-p', String(status.pid), '-o', 'rss='], { encoding: 'utf8' }).trim()) / 1024);
}

const residentBeforeMiB = residentMiB();
const first = await request([system, question]);
const followUp = await request([system, question, { role: 'assistant', content: first.output },
  { role: 'user', content: '내 산책 모임 이름을 그대로 써 줘. 이름만 써 줘.' }], { maxTokens: 40 });
const concurrent = await Promise.all([1, 2].map((index) => request([system,
  { role: 'user', content: `봄에 즐길 소소한 활동 ${index + 1}가지를 한 문장으로 추천해 줘.` }], { maxTokens: 48 })));
const cancelled = await request([system, { role: 'user', content: '천 가지 한국어 낱말을 길게 나열해 줘.' }],
  { maxTokens: 512, cancelAfter: 3 });
const afterCancel = await request([system, { role: 'user', content: '한국어로 한 문장만 인사해 줘.' }], { maxTokens: 24 });
console.log(JSON.stringify({ residentBeforeMiB, residentAfterMiB: residentMiB(), first, followUp,
  concurrent, cancelled, afterCancel }, null, 2));
