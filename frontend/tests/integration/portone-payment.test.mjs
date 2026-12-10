import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizePayment, PortOnePayments, validPaymentId } from '../../../infrastructure/supabase/functions/pilot-payments/portone.ts';

const expected = {
  id: '6c00aba6-04b3-4c90-8543-81ca494ee5fe', person: 'bd926446-7d0b-4051-88f4-99f383b53b9e',
  amount: 5000, currency: 'KRW', storeId: 'synthetic-store', channelKey: 'synthetic-channel', mode: 'TEST',
};
const paidAt = '2026-12-10T10:00:00Z';
const payment = {
  id: expected.id, customer: { id: expected.person }, status: 'PAID', storeId: expected.storeId,
  transactionId: 'synthetic-transaction', channel: { key: expected.channelKey, type: expected.mode },
  amount: { total: 5000, paid: 5000, cancelled: 0 }, currency: 'KRW', version: 'V2',
  method: { type: 'PaymentMethodCard' }, statusChangedAt: paidAt, paidAt,
};

test('authoritative PortOne V2 observations check ownership, charge and channel', () => {
  assert.equal(validPaymentId(expected.id), true);
  assert.equal(validPaymentId('../payment'), false);
  assert.deepEqual(normalizePayment(expected, payment), {
    state: 'PAID', transaction: payment.transactionId, at: paidAt, paid: paidAt,
  });
  for (const changed of [
    { id: expected.person }, { currency: 'USD' }, { storeId: 'wrong' }, { customer: { id: 'someone-else' } },
    { channel: { ...payment.channel, type: 'LIVE' } }, { amount: { ...payment.amount, total: 1 } },
    { amount: { ...payment.amount, paid: 1 } }, { transactionId: '' }, { method: { type: 'PaymentMethodTransfer' } },
  ]) assert.equal(normalizePayment(expected, { ...payment, ...changed }).state, 'MISMATCH');
  assert.equal(normalizePayment(expected, { ...payment, status: 'READY' }).state, 'PENDING');
  assert.equal(normalizePayment(expected, { ...payment, status: 'PAY_PENDING' }).state, 'PROCESSING');
});

test('requested and partial cancellations never appear as complete refunds', () => {
  assert.equal(normalizePayment(expected, { ...payment, cancellations: [{ status: 'REQUESTED' }] }).state, 'REFUNDING');
  assert.equal(normalizePayment(expected, { ...payment, status: 'PARTIAL_CANCELLED',
    amount: { ...payment.amount, cancelled: 100 } }).state, 'MISMATCH');
  assert.equal(normalizePayment(expected, { ...payment, status: 'CANCELLED',
    amount: { ...payment.amount, cancelled: 5000 } }).state, 'REFUNDED');
});

test('repeated cancellation sends the same server amount and idempotency key', async () => {
  const requests = [];
  const provider = new PortOnePayments('synthetic-secret', async (url, init) => {
    requests.push({ url, ...init });
    return init.method === 'GET' ? Response.json(payment) : Response.json({});
  });
  await provider.prepare(expected);
  await provider.cancel(expected);
  await provider.cancel(expected);
  assert.equal((await provider.lookup(expected)).state, 'PAID');
  assert.deepEqual(requests.map(({ url }) => url.hostname), Array(4).fill('api.portone.io'));
  assert.equal(requests[3].url.searchParams.get('storeId'), expected.storeId);
  assert.notEqual(requests[0].headers.get('Idempotency-Key'), requests[1].headers.get('Idempotency-Key'));
  assert.equal(requests[1].headers.get('Idempotency-Key'), requests[2].headers.get('Idempotency-Key'));
  assert.equal(JSON.parse(requests[1].body).amount, 5000);
  assert.equal(JSON.parse(requests[1].body).currentCancellableAmount, 5000);
});
