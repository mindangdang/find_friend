export interface IdentityVerificationProvider {
  start(userId: string): Promise<{ redirectUrl: string; reference: string }>;
  verifyWebhook(request: Request): Promise<{ userId: string; reference: string; birthDate: string }>;
}

export interface FaceVerificationProvider {
  start(userId: string, photoPath: string): Promise<{ redirectUrl: string; reference: string }>;
  verifyWebhook(request: Request): Promise<{ userId: string; reference: string; photoPath: string }>;
}

export interface PaymentProvider {
  request(input: { amount: number; orderId: string; idempotencyKey: string }): Promise<{ transactionId: string }>;
  verify(transactionId: string, expectedAmount: number): Promise<boolean>;
  cancel(transactionId: string, idempotencyKey: string): Promise<void>;
  refund(transactionId: string, idempotencyKey: string): Promise<void>;
  status(transactionId: string): Promise<'PENDING' | 'HELD' | 'REFUNDED' | 'FAILED'>;
  verifyWebhook(request: Request): Promise<{ transactionId: string; event: string }>;
}
