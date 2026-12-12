import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { z } from 'zod';
import { Button, Card, ErrorText, Field, Heading, Screen, Skeleton, T } from '@/components/ui';
import { rpcOutput } from '@/infrastructure/supabase/rpc';
import { seoulTime } from './contract';

const benefitRow = z.object({
  id: z.uuid(), title: z.string(), terms: z.string(), type: z.string(), provider: z.string(), venue: z.string(),
  normalPrice: z.number(), finalPrice: z.number(), startsAt: z.string(), endsAt: z.string(), expiresAt: z.string(),
  minimum: z.number(), maximum: z.number(), fixture: z.boolean(), proposal: z.uuid().nullable(),
  claimed: z.boolean().nullable(), used: z.boolean().nullable(),
});
const codeResult = z.object({ code: z.string(), used: z.boolean() });
const price = new Intl.NumberFormat('ko-KR');

export function Benefits({ room, uid }: { room: string; uid: string }) {
  const list = useQuery({
    queryKey: [uid, 'socialing-benefits', room], gcTime: 0, retry: false,
    queryFn: () => rpcOutput('socialing_benefits', 'list', { room }, z.array(benefitRow)),
  });
  return <>
    <Heading title="장소 혜택" subtitle="혜택은 선택사항이에요. 가격과 이용 조건을 확인해 주세요." />
    {list.isPending && <Skeleton count={1} />}
    <ErrorText error={list.error} retry={() => void list.refetch()} />
    {list.data?.length === 0 && <T>현재 이 활동과 일정에 적용되는 제휴 혜택이 없어요. 그룹 약속은 계속 정할 수 있어요.</T>}
    {list.data?.map((item) => <Benefit key={item.id + ':' + item.proposal} room={room} item={item} />)}
  </>;
}

function Benefit({ room, item }: { room: string; item: z.infer<typeof benefitRow> }) {
  const claim = useMutation({
    mutationFn: () => rpcOutput('socialing_benefits', 'claim', { room, id: item.id, proposal: item.proposal }, codeResult),
  });
  const used = item.used || claim.data?.used;
  return <Card>
    <Heading title={item.title} subtitle={item.provider + ' · ' + item.venue} />
    {item.fixture && <T type="small">체험용 예시 혜택</T>}
    <T>정상가 {price.format(item.normalPrice)}원 · 혜택 적용가 {price.format(item.finalPrice)}원</T>
    <T>{item.terms}</T>
    <T type="small">{item.minimum}~{item.maximum}명 · {seoulTime(item.startsAt)} ~ {seoulTime(item.endsAt)}</T>
    <T type="small">사용 기한 {seoulTime(item.expiresAt)}</T>
    {used ? <T>이미 사용한 혜택이에요.</T> : claim.data ? <>
      <T type="h3" selectable>{claim.data.code}</T>
      <T type="small">방문 확인 후 매장 담당자에게 그룹 코드를 보여 주세요.</T>
    </> : item.proposal ? <Button label={item.claimed ? '그룹 코드 보기' : '그룹 코드 발급'} variant="secondary"
      busy={claim.isPending} onPress={() => claim.mutate()} />
      : <T type="small">해당 장소와 시간으로 약속을 확정하면 그룹 코드를 발급받을 수 있어요.</T>}
    <ErrorText error={claim.error} />
  </Card>;
}

export function BenefitRedemption() {
  const [code, setCode] = useState('');
  const redeem = useMutation({
    mutationFn: () => rpcOutput('socialing_benefits', 'redeem', { code: code.trim().toLowerCase() },
      z.object({ state: z.enum(['USED', 'REDEEMED']) })),
    onSuccess: () => setCode(''),
  });
  return <Screen back pageWidth={565}>
    <Heading title="제휴 혜택 사용 확인" subtitle="방문 확인이 끝난 그룹의 코드를 입력해 주세요." />
    <Card>
      <Field label="그룹 코드" value={code} onChangeText={(value) => { setCode(value); redeem.reset(); }}
        autoCapitalize="none" autoCorrect={false} maxLength={32} editable={!redeem.isPending} />
      <Button label="혜택 사용 처리" busy={redeem.isPending} disabled={!/^[a-f0-9]{32}$/i.test(code.trim())} onPress={() => redeem.mutate()} />
      <ErrorText error={redeem.error} />
      {redeem.data && <T accessibilityLiveRegion="polite">{redeem.data.state === 'USED' ? '이미 사용한 코드예요.' : '혜택 사용을 확인했어요.'}</T>}
    </Card>
  </Screen>;
}
