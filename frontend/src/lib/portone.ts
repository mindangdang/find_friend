type PortOneIdentityRequest = {
  storeId: string;
  channelKey: string;
  identityVerificationId: string;
  redirectUrl: string;
};

type PortOnePaymentRequest = {
  storeId: string;
  channelKey: string;
  paymentId: string;
  orderName: string;
  totalAmount: number;
  currency: 'CURRENCY_KRW';
  payMethod: 'CARD';
  customer: { customerId: string };
  redirectUrl: string;
  forceRedirect: true;
};

type PortOneResult = { code?: string; message?: string };

type PortOneBrowser = {
  requestIdentityVerification(request: PortOneIdentityRequest): Promise<(PortOneResult & { identityVerificationId?: string }) | undefined>;
  requestPayment(request: PortOnePaymentRequest): Promise<(PortOneResult & { paymentId?: string }) | undefined>;
};

type PortOneWindow = Window & { PortOne?: PortOneBrowser };

let loading: Promise<PortOneBrowser> | undefined;

export function loadPortOne(): Promise<PortOneBrowser> {
  if (typeof window === 'undefined' || !window.isSecureContext) {
    return Promise.reject(new Error('보안 연결이 가능한 웹 브라우저에서 다시 시도해 주세요.'));
  }
  const browser: PortOneWindow = window;
  if (browser.PortOne) return Promise.resolve(browser.PortOne);
  loading ??= new Promise<PortOneBrowser>((resolve, reject) => {
    const script = document.createElement('script');
    const fail = () => {
      script.remove();
      reject(new Error('인증·결제 화면을 불러오지 못했어요. 다시 시도해 주세요.'));
    };
    script.src = 'https://cdn.portone.io/v2/browser-sdk.js';
    script.onload = () => browser.PortOne ? resolve(browser.PortOne) : fail();
    script.onerror = fail;
    document.head.appendChild(script);
  }).catch((error: unknown) => {
    loading = undefined;
    throw error;
  });
  return loading;
}
