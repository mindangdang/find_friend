import { verify } from 'npm:@portone/server-sdk@0.20.4/webhook';
import { validPaymentId, type PaymentRecord } from './portone.ts';

export async function signedPaymentEvent(secret: string, body: string, headers: Headers) {
  const payload = await verify(secret, body, Object.fromEntries(headers));
  if (typeof payload.type !== 'string' || !payload.type.startsWith('Transaction.')
    || !('data' in payload) || !payload.data || !('paymentId' in payload.data)
    || !validPaymentId(payload.data.paymentId)) return null;
  return { paymentId: payload.data.paymentId, type: payload.type,
    transactionId: 'transactionId' in payload.data ? payload.data.transactionId : null,
    storeId: 'storeId' in payload.data ? payload.data.storeId : null };
}

export function needsPaymentLookup(payment: PaymentRecord, event: NonNullable<Awaited<ReturnType<typeof signedPaymentEvent>>>) {
  if (payment.state === 'REFUNDED') return false;
  return !(payment.state === 'HELD' && event.type === 'Transaction.Paid'
    && typeof event.transactionId === 'string' && event.transactionId === payment.transactionId
    && event.storeId === payment.storeId);
}
