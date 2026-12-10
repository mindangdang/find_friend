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
  assert.equal(normalizePayment(expected, { ...payment, status: 'READY', channel: undefined }).state, 'PENDING');
  assert.equal(normalizePayment(expected, { ...payment, status: 'READY', storeId: 'wrong' }).state, 'MISMATCH');
  assert.equal(normalizePayment(expected, { ...payment, status: 'FAILED', channel: undefined }).state, 'FAILED');
  assert.equal(normalizePayment(expected, { ...payment, status: 'PAY_PENDING' }).state, 'PROCESSING');
  assert.equal(normalizePayment(expected, { ...payment, updatedAt: '2026-12-10T10:30:00Z' }).at, paidAt);
  assert.throws(() => normalizePayment(expected, { ...payment, statusChangedAt: undefined, updatedAt: paidAt }), /status timestamp/);
});

test('requested and partial cancellations never appear as complete refunds', () => {
  const requestedAt = '2026-12-10T10:01:00Z';
  const cancelledAt = '2026-12-10T10:02:00Z';
  const oldRequest = { status: 'REQUESTED', totalAmount: expected.amount, requestedAt: '2026-12-10T10:00:30Z' };
  const request = { ...oldRequest, requestedAt };
  assert.deepEqual(normalizePayment(expected, { ...payment, cancellations: [request, oldRequest] }), {
    state: 'REFUNDING', transaction: payment.transactionId, at: requestedAt, paid: paidAt,
  });
  assert.equal(normalizePayment(expected, { ...payment, cancellations: [{ status: 'REQUESTED' }] }).state, 'MISMATCH');
  assert.equal(normalizePayment(expected, { ...payment, cancellations: [{ ...request, totalAmount: 100 }] }).state, 'MISMATCH');
  assert.equal(normalizePayment(expected, { ...payment, status: 'PARTIAL_CANCELLED',
    amount: { ...payment.amount, cancelled: 100 } }).state, 'MISMATCH');
  const cancelled = { ...payment, status: 'CANCELLED', cancelledAt, statusChangedAt: '2026-12-10T10:03:00Z',
    amount: { ...payment.amount, cancelled: 5000 } };
  assert.deepEqual(normalizePayment(expected, cancelled), {
    state: 'REFUNDED', transaction: payment.transactionId, at: cancelledAt, paid: paidAt,
  });
  assert.equal(normalizePayment(expected, { ...cancelled, cancelledAt: undefined }).state, 'MISMATCH');
  assert.equal(normalizePayment(expected, { ...cancelled, amount: { ...cancelled.amount, cancelled: 100 } }).state, 'MISMATCH');
  const noCardDetails = { ...cancelled, paidAt: undefined, method: undefined };
  assert.equal(normalizePayment(expected, noCardDetails).state, 'MISMATCH');
  assert.equal(normalizePayment({ ...expected, transactionId: 'other', paidAt }, noCardDetails).state, 'MISMATCH');
  assert.equal(normalizePayment({ ...expected, transactionId: payment.transactionId, paidAt }, noCardDetails).state, 'REFUNDED');
});

test('transient provider errors remain distinguishable from a missing transaction', async () => {
  const missing = new PortOnePayments('synthetic-secret', async () => new Response(null, { status: 404 }));
  const unavailable = new PortOnePayments('synthetic-secret', async (_, { signal }) => {
    assert.equal(signal instanceof AbortSignal, true);
    return new Response(null, { status: 503 });
  });
  assert.equal(await missing.lookup(expected), null);
  await assert.rejects(unavailable.lookup(expected), /lookup unavailable/);
  await assert.rejects(unavailable.cancel(expected), /response unavailable/);
  const future = new PortOnePayments('synthetic-secret', async () => Response.json({
    ...payment, statusChangedAt: '2099-12-10T10:00:00Z',
  }));
  await assert.rejects(future.lookup(expected), /status timestamp unavailable/);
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
