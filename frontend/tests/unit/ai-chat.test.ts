import { expect, test } from '@jest/globals';
import { readAiEvents, resolveLocalAiOrigin } from '@/features/ai/protocol';
import { markdownBlocks, markdownInline } from '@/features/ai/markdown';

test('로컬 개발 웹에서만 경로나 사용자 정보가 없는 AI 주소를 사용한다', () => {
  expect(resolveLocalAiOrigin('http://127.0.0.1:8000', 'http://localhost:8081')).toBe('http://127.0.0.1:8000');
  expect(resolveLocalAiOrigin('http://[::1]:8000', 'http://127.0.0.1:8081')).toBe('http://[::1]:8000');
  for (const endpoint of ['https://localhost:8000', 'http://127.0.0.1:8000/path', 'http://localhost:8000?x=y',
    'http://user@127.0.0.1:8000', 'http://127.0.0.1.example.com:8000', 'http://2130706433:8000', 'http://127.1:8000',
    'http://localhost:8000\n']) {
    expect(resolveLocalAiOrigin(endpoint, 'http://localhost:8081')).toBeNull();
  }
  expect(resolveLocalAiOrigin('http://localhost:8000', 'https://example.com')).toBeNull();
  expect(resolveLocalAiOrigin('http://localhost:8000', undefined)).toBeNull();
});

test('SSE 경계와 CRLF가 버퍼를 가로질러도 같은 순서로 메시지를 읽는다', () => {
  const first = readAiEvents(': ping\r\n\r\ndata: {"type":"delta",\r\n');
  expect(first.events).toEqual([]);
  const second = readAiEvents(first.remainder + 'data: "text":"안녕"}\r\n\r');
  expect(second.events).toEqual([]);
  const third = readAiEvents(second.remainder + '\ndata: {"type":"done"}\n\n');
  expect(third).toEqual({ events: [{ type: 'delta', text: '안녕' }, { type: 'done' }], remainder: '' });
  expect(() => readAiEvents('data: {"type":"delta","text":5}\n\n')).toThrow();
  expect(() => readAiEvents('data: ' + 'x'.repeat(65_537))).toThrow();
});

test('Markdown 제목, 목록, 코드 블록과 인라인 강조를 화면용 데이터로만 해석한다', () => {
  expect(markdownBlocks('# 제목\n\n- 목록\n\n```js\n<script>alert(1)</script>\n```\n\n![사진](https://example.com)')).toEqual([
    { kind: 'heading', lines: ['제목'] }, { kind: 'list', lines: ['• 목록'] },
    { kind: 'code', lines: ['<script>alert(1)</script>'], language: 'js' },
    { kind: 'paragraph', lines: ['![사진](https://example.com)'] },
  ]);
  expect(markdownBlocks('~~~py\nprint(2)')).toEqual([{ kind: 'code', lines: ['print(2)'], language: 'py' }]);
  expect(markdownInline('**굵게** 와 `x` *기울임* [눌러요](javascript:alert(1))')).toEqual([
    { kind: 'strong', text: '굵게' }, { kind: 'plain', text: ' 와 ' }, { kind: 'code', text: 'x' },
    { kind: 'plain', text: ' ' }, { kind: 'emphasis', text: '기울임' },
    { kind: 'plain', text: ' [눌러요](javascript:alert(1))' },
  ]);
});
