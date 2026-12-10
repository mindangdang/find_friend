export type PaymentRecord = {
  id: string; person: string; path: string | null; amount: number; currency: string;
  storeId: string; channelKey: string; mode: 'TEST' | 'LIVE'; state: string;
};

type Snapshot = {
  state: 'PAID' | 'REFUNDED' | 'REFUNDING' | 'FAILED' | 'MISMATCH' | 'PENDING' | 'PROCESSING';
  transaction: string | null; at: string; paid: string | null;
};

export function validPaymentId(id: unknown): id is string {
  return typeof id === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id);
}

function record(value: unknown) {
  return typeof value === 'object' && value !== null ? value as Record<string, unknown> : {};
}

function date(value: unknown) {
  return typeof value === 'string' && Number.isFinite(Date.parse(value)) ? value : null;
}

export function normalizePayment(expected: PaymentRecord, value: unknown): Snapshot {
  const payment = record(value);
  const channel = record(payment.channel);
  const amount = record(payment.amount);
  const method = record(payment.method);
  const customer = record(payment.customer);
  const at = date(payment.updatedAt) ?? date(payment.statusChangedAt);
  if (!at) throw new Error('Missing status timestamp');
  const transaction = typeof payment.transactionId === 'string' && /^[\w-]{1,200}$/.test(payment.transactionId)
    ? payment.transactionId : null;
  const paid = date(payment.paidAt);
  const scoped = payment.id === expected.id && payment.storeId === expected.storeId
    && channel.key === expected.channelKey && channel.type === expected.mode
    && payment.version === 'V2' && payment.currency === expected.currency && amount.total === expected.amount;
  if (payment.status === 'READY') return { state: 'PENDING', transaction: null, at, paid: null };
  if (!scoped) return { state: 'MISMATCH', transaction: null, at, paid: null };
  if (payment.status === 'PAY_PENDING') return { state: 'PROCESSING', transaction: null, at, paid: null };
  if (payment.status === 'FAILED') return { state: 'FAILED', transaction: null, at, paid: null };
  if (method.type !== 'PaymentMethodCard' || customer.id !== expected.person || !transaction || !paid ||
    amount.paid !== expected.amount || Date.parse(paid) > Date.parse(at)) {
    return { state: 'MISMATCH', transaction: null, at, paid: null };
  }
  if (payment.status === 'CANCELLED' && amount.cancelled === expected.amount) {
    return { state: 'REFUNDED', transaction, at, paid };
  }
  if (payment.status === 'PAID' && amount.cancelled === 0) {
    const cancellations = Array.isArray(payment.cancellations) ? payment.cancellations : [];
    const pending = cancellations.some((item) => record(item).status === 'REQUESTED');
    return { state: pending ? 'REFUNDING' : 'PAID', transaction, at, paid };
  }
  return { state: 'MISMATCH', transaction: null, at, paid: null };
}

export class PortOnePayments {
  private secret: string;
  private fetcher: typeof fetch;

  constructor(secret: string, fetcher: typeof fetch = fetch) {
    this.secret = secret;
    this.fetcher = fetcher;
  }

  private request(payment: PaymentRecord, operation: '' | '/pre-register' | '/cancel', body?: object) {
    const url = new URL('https://api.portone.io/payments/' + encodeURIComponent(payment.id) + operation);
    const headers = new Headers({ Authorization: 'PortOne ' + this.secret, Accept: 'application/json' });
    if (body) {
      headers.set('Content-Type', 'application/json');
      headers.set('Idempotency-Key', '"' + payment.id + operation.replace('/', '-') + '"');
    } else {
      url.searchParams.set('storeId', payment.storeId);
    }
    return this.fetcher(url, { method: body ? 'POST' : 'GET', headers, redirect: 'error',
      ...(body ? { body: JSON.stringify({ storeId: payment.storeId, ...body }) } : {}),
      signal: AbortSignal.timeout(60_000) });
  }

  async lookup(payment: PaymentRecord): Promise<Snapshot | null> {
    const result = await this.request(payment, '');
    if (result.status === 404) return null;
    if (!result.ok) throw new Error('Payment lookup unavailable');
    return normalizePayment(payment, await result.json());
  }

  async prepare(payment: PaymentRecord) {
    const result = await this.request(payment, '/pre-register', { totalAmount: payment.amount, currency: payment.currency });
    if (!result.ok) throw new Error('Payment session unavailable');
  }

  async cancel(payment: PaymentRecord) {
    const result = await this.request(payment, '/cancel', {
      amount: payment.amount, currentCancellableAmount: payment.amount, reason: 'Find Friend 활동 보증금 반환',
    });
    if (!result.ok) throw new Error('Cancellation response unavailable');
  }
}
