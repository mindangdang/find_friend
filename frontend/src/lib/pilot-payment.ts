import { Platform } from 'react-native';
import { z } from 'zod';
import { idSchema } from '@/infrastructure/supabase/contracts';
import { supabase, useApp } from './api';
import { pilotOrigin } from './config';
import { loadPortOne } from './portone';
import { reportBrowserFailure } from './monitoring';

export const paymentState = z.enum(['PAYMENT_PENDING', 'PAYMENT_PROCESSING', 'CANCEL_PENDING', 'PAYMENT_FAILED', 'HELD', 'UNDER_REVIEW',
  'REFUND_PENDING', 'REFUND_PROCESSING', 'REFUNDED', 'REFUND_FAILED', 'PAYMENT_REVIEW']);

export const paymentStateLabel: Record<z.infer<typeof paymentState>, string> = {
  PAYMENT_PENDING: '결제 대기',
  PAYMENT_PROCESSING: '결제 처리 중',
  CANCEL_PENDING: '참가 취소 · 카드 승인 확인 중',
  PAYMENT_FAILED: '결제가 완료되지 않았어요',
  HELD: '보증금 예치 완료',
  UNDER_REVIEW: '운영자 검토 중',
  REFUND_PENDING: '보증금 반환 대기',
  REFUND_PROCESSING: '보증금 반환 처리 중',
  REFUNDED: '보증금 전액 반환',
  REFUND_FAILED: '운영자가 반환을 확인하고 있어요',
  PAYMENT_REVIEW: '운영자가 결제를 확인하고 있어요',
};

const checkout = z.object({ storeId: z.string(), channelKey: z.string(), paymentId: idSchema,
  totalAmount: z.literal(5000), customer: z.object({ customerId: idSchema }), redirectUrl: z.url() });
const result = z.object({ status: paymentState, destination: z.string().nullable() });

export function pilotPaymentBrowser() {
  return Platform.OS === 'web' && typeof window !== 'undefined' && window.isSecureContext
    && pilotOrigin !== null && window.location.origin === pilotOrigin;
}

async function command(action: string, body: object) {
  if (!pilotPaymentBrowser()) throw new Error('파일럿 웹 주소를 브라우저에서 열어 주세요.');
  const response = await supabase.functions.invoke('pilot-payments/' + action, { body });
  if (response.error) {
    const context = response.error.context;
    if (!(context instanceof Response) || context.status >= 500) reportBrowserFailure('payment_gateway');
    throw new Error('결제 상태를 확인하지 못했어요. 잠시 후 다시 시도해 주세요.');
  }
  return response.data as unknown;
}

export async function paymentAvailable() {
  const response = await command('available', {});
  return z.object({ available: z.boolean() }).parse(response).available;
}

export async function verifyPayment(paymentId: string) {
  return result.parse(await command('verify', { paymentId }));
}

export async function startDeposit(id: string, version: number, agreed: boolean) {
  if (/KAKAOTALK|Instagram|FB_IAB|FBAN|FBAV|NAVER\(/i.test(window.navigator.userAgent)) {
    throw new Error('Safari 또는 Chrome에서 약속을 열고 다시 시도해 주세요.');
  }
  const uid = useApp.getState().uid;
  const [sdk, response] = await Promise.all([loadPortOne(), command('start', { id, version, agreed })]);
  const prepared = z.union([checkout, result.pick({ status: true })]).parse(response);
  if ('status' in prepared) return;
  const target = new URL(prepared.redirectUrl);
  if (target.origin !== pilotOrigin || target.pathname !== '/payment-return'
    || target.searchParams.get('checkout') !== prepared.paymentId
    || !uid || uid !== prepared.customer.customerId || uid !== useApp.getState().uid) {
    throw new Error('결제 계정과 복귀 주소를 확인해 주세요.');
  }
  const payment = await sdk.requestPayment({ ...prepared, orderName: 'Find Friend 활동 보증금',
    currency: 'CURRENCY_KRW', payMethod: 'CARD', forceRedirect: true });
  if (payment?.code) throw new Error('결제가 완료되지 않았어요. 약속에서 다시 확인해 주세요.');
  if (payment?.paymentId === prepared.paymentId) await verifyPayment(prepared.paymentId);
}
