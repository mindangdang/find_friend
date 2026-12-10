import assert from 'node:assert/strict';
import { needsPaymentLookup, signedPaymentEvent } from './webhook.ts';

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
  assert.equal((await signedPaymentEvent(secret, payload, signed))?.paymentId, paymentId);
  await assert.rejects(() => signedPaymentEvent(secret, payload + ' ', signed));
  await assert.rejects(async () => signedPaymentEvent(secret, payload, await headers(now - 600)));
  await assert.rejects(() => signedPaymentEvent(secret, payload, new Headers()));
});

Deno.test('only a signed approval for an already applied transaction can skip lookup while the deposit is held', async () => {
  const event = await signedPaymentEvent(secret, payload, await headers(Math.floor(Date.now() / 1000)));
  assert.ok(event);
  const held = {
    id: paymentId, person: 'fixture', path: null, amount: 5000, currency: 'KRW',
    storeId: 'fixture', channelKey: 'fixture', mode: 'TEST' as const, state: 'HELD', transactionId: 'fixture',
  };
  assert.equal(needsPaymentLookup(held, event), false);
  assert.equal(needsPaymentLookup({ ...held, state: 'PAYMENT_PENDING' }, event), true);
  assert.equal(needsPaymentLookup({ ...held, transactionId: 'other' }, event), true);
  assert.equal(needsPaymentLookup({ ...held, storeId: 'other' }, event), true);
  const cancellation = payload.replace('Transaction.Paid', 'Transaction.Cancelled');
  const cancelled = await signedPaymentEvent(secret, cancellation, await headers(Math.floor(Date.now() / 1000), cancellation));
  assert.ok(cancelled);
  assert.equal(needsPaymentLookup(held, cancelled), true);
  assert.equal(needsPaymentLookup({ ...held, state: 'REFUNDED' }, cancelled), false);
});
