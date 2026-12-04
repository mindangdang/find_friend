import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { test } from 'node:test';
import { verifiedBody } from '../../../infrastructure/supabase/functions/_shared/webhook.ts';

const secret = 'local-test-signature-fixture-only';
const timestamp = '1796270400';
const now = Number(timestamp) * 1000;
const payload = '{"reference":"가상 이벤트"}';
const digest = (body) => 'sha256=' + createHmac('sha256', secret).update(timestamp + '.' + body).digest('hex');
const request = (body, signature) => new Request('http://localhost', {
  method: 'POST', body, headers: { 'x-dongne-timestamp': timestamp, 'x-dongne-signature': signature },
});

test('웹훅 원문 서명, 변경된 본문, 시간 초과와 크기 제한', async () => {
  assert.equal(await verifiedBody(request(payload, digest(payload)), secret, now), payload);
  assert.equal(await verifiedBody(request(payload + ' ', digest(payload)), secret, now), null);
  assert.equal(await verifiedBody(request(payload, digest(payload)), secret, now + 301_000), null);
  const big = 'x'.repeat(8193);
  assert.equal(await verifiedBody(request(big, digest(big)), secret, now), null);
});
