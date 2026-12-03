export type Coordinates = { lat: number; lon: number };

export interface IdentityVerificationProvider {
  start(userId: string): Promise<{ redirectUrl: string; reference: string }>;
  verifyWebhook(request: Request): Promise<{ userId: string; reference: string; birthDate: string }>;
}

export interface FaceVerificationProvider {
  start(userId: string, photoPath: string): Promise<{ redirectUrl: string; reference: string }>;
  verifyWebhook(request: Request): Promise<{ userId: string; reference: string; photoPath: string }>;
}

export interface TransitRoutingProvider {
  minutes(from: Coordinates, to: Coordinates): Promise<number | null>;
}

export interface PaymentProvider {
  request(input: { amount: number; orderId: string; idempotencyKey: string }): Promise<{ transactionId: string }>;
  verify(transactionId: string, expectedAmount: number): Promise<boolean>;
  cancel(transactionId: string, idempotencyKey: string): Promise<void>;
  refund(transactionId: string, idempotencyKey: string): Promise<void>;
  status(transactionId: string): Promise<'PENDING' | 'HELD' | 'REFUNDED' | 'FAILED'>;
  verifyWebhook(request: Request): Promise<{ transactionId: string; event: string }>;
}

export class ODsayTransitRoutingProvider implements TransitRoutingProvider {
  constructor(private readonly key: string) {}

  async minutes(from: Coordinates, to: Coordinates) {
    const endpoint = new URL('https://api.odsay.com/v1/api/searchPubTransPathT');
    endpoint.search = new URLSearchParams({
      SX: String(from.lon), SY: String(from.lat), EX: String(to.lon), EY: String(to.lat), apiKey: this.key,
    }).toString();
    const response = await fetch(endpoint, { signal: AbortSignal.timeout(5000) });
    if (!response.ok) return null;
    const data = await response.json() as { result?: { path?: { info?: { totalTime?: unknown } }[] } };
    const times = data.result?.path?.map((route) => route.info?.totalTime)
      .filter((value): value is number => typeof value === 'number' && Number.isInteger(value) && value > 0) ?? [];
    return times.length ? Math.min(...times) : null;
  }
}
