import { verify } from 'npm:@portone/server-sdk@0.20.4/webhook';
import { validPaymentId } from './portone.ts';

export async function signedPaymentId(secret: string, body: string, headers: Headers) {
  const payload = await verify(secret, body, Object.fromEntries(headers));
  if (typeof payload.type !== 'string' || !payload.type.startsWith('Transaction.')
    || !('data' in payload) || !payload.data || !('paymentId' in payload.data)
    || !validPaymentId(payload.data.paymentId)) return null;
  return payload.data.paymentId;
}
