import { useQuery } from '@tanstack/react-query';
import { useLocalSearchParams } from 'expo-router';
import { Busy, Button, Card, ErrorText, Heading, NavRow, Screen, T } from '@/components/ui';
import { idSchema } from '@/infrastructure/supabase/contracts';
import { useApp } from '@/lib/api';
import { paymentStateLabel, pilotPaymentBrowser, verifyPayment } from '@/lib/pilot-payment';

const automaticChecks = 7;

export default function PaymentReturn() {
  const { checkout } = useLocalSearchParams<{ checkout?: string }>();
  const uid = useApp((state) => state.uid);
  const ready = useApp((state) => state.ready);
  const payment = idSchema.safeParse(checkout).data;
  const allowed = pilotPaymentBrowser();
  const result = useQuery({
    queryKey: [uid, 'pilot-payment', payment], enabled: Boolean(uid && payment && allowed),
    queryFn: () => verifyPayment(payment!),
    refetchInterval: ({ state }) => state.data && state.dataUpdateCount < automaticChecks
      && ['PAYMENT_PENDING', 'PAYMENT_PROCESSING'].includes(state.data.status) ? 10_000 : false,
    refetchOnWindowFocus: false,
    retry: 1,
  });
  const status = result.data?.status;
  const destination = result.data?.destination ?? '';
  const match = destination.match(/^(\/my-group\?activity=|\/meeting-proposal\/)([0-9a-f-]+)$/);
  const activity = idSchema.safeParse(match?.[2]).data;
  return <Screen pageWidth={520}>
    <Heading title="활동 보증금" />
    <Card>
      {!ready || (uid && payment && allowed && result.isPending) ? <Busy /> : null}
      {ready && !uid && <T>결제한 계정으로 로그인하고 약속에서 상태를 확인해 주세요.</T>}
      {ready && Boolean(uid) && (!payment || !allowed) && <T>약속 화면에서 보증금 상태를 확인해 주세요.</T>}
      <ErrorText error={result.error} retry={() => void result.refetch()} />
      {status ? <T accessibilityLiveRegion="polite">{paymentStateLabel[status]}</T> : null}
      {(status === 'PAYMENT_PENDING' || status === 'PAYMENT_PROCESSING') && <>
        <T type="small">결제사 확인을 기다리고 있어요. 약속 화면에서도 상태를 확인할 수 있어요.</T>
        {!result.isError && <Button label="결제 상태 다시 확인" disabled={result.isFetching} onPress={() => void result.refetch()} />}
      </>}
      {activity && match?.[1] === '/my-group?activity='
        ? <NavRow href={{ pathname: '/group-activity/[id]', params: { id: activity } }} title="그룹 활동으로" icon="calendar" />
        : activity ? <NavRow href={{ pathname: '/meeting-proposal/[id]', params: { id: activity } }} title="2인 약속으로" icon="calendar" />
          : <NavRow href="/my-applications" title="신청 상황 보기" icon="calendar" />}
    </Card>
  </Screen>;
}
