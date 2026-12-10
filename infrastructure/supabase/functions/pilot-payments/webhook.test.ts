import assert from 'node:assert/strict';
import { signedPaymentId } from './webhook.ts';

const paymentId = 'd28d134a-383d-456b-8bbd-2523340dac83';
const payload = JSON.stringify({
  type: 'Transaction.Paid', timestamp: '2026-12-10T10:00:00Z',
  data: { paymentId, storeId: 'fixture', transactionId: 'fixture' },
});
const keyBytes = new TextEncoder().encode('synthetic-webhook-key-used-only-by-this-test');
const secret = 'whsec_' + btoa(String.fromCharCode(...keyBytes));

async function headers(timestamp: number, body = payload) {
  const id = 'synthetic-webhook-event';
  const key = await crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const input = new TextEncoder().encode(id + '.' + timestamp + '.' + body);
  const signature = await crypto.subtle.sign('HMAC', key, input);
  return new Headers({
    'webhook-id': id, 'webhook-timestamp': String(timestamp),
    'webhook-signature': 'v1,' + btoa(String.fromCharCode(...new Uint8Array(signature))),
  });
}

Deno.test('PortOne signature protects the body and rejects expired delivery', async () => {
  const now = Math.floor(Date.now() / 1000);
  const signed = await headers(now);
  assert.equal(await signedPaymentId(secret, payload, signed), paymentId);
  await assert.rejects(() => signedPaymentId(secret, payload + ' ', signed));
  await assert.rejects(async () => signedPaymentId(secret, payload, await headers(now - 600)));
  await assert.rejects(() => signedPaymentId(secret, payload, new Headers()));
});
