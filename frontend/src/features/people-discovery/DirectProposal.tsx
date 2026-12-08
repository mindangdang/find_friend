import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Button, Card, Choice, Empty, ErrorText, Heading, NavRow, Row, Screen, Skeleton, T } from '@/components/ui';
import { ActivitySearch } from '@/features/meeting-opportunities/Discovery';
import { ProposalTerms } from '@/features/meeting-proposals/ProposalTerms';
import { useProposalOptions, useProposalWrite } from '@/features/meeting-proposals/api';
import { idSchema } from '@/infrastructure/supabase/contracts';
import { randomUUID } from 'expo-crypto';
import { directLabel, directPurpose, usePeople } from './api';

export default function DirectProposal() {
  const { personId } = useLocalSearchParams<{ personId?: string }>();
  const person = idSchema.safeParse(personId).data;
  const query = usePeople({ person }, Boolean(person));
  const target = query.data?.[0];
  return <Screen back pageWidth={610}>
    <Heading title={target ? target.nickname + '님께 1:1 활동 제안' : '1:1 활동 제안'} />
    {Boolean(person) && query.isPending && <Skeleton />}
    <ErrorText error={query.error} retry={() => void query.refetch()} />
    {target?.direct.length ? <Compose key={target.id} target={target.id} purposes={target.direct} />
      : (!person || query.data) && <Empty title="지금은 1:1 제안을 받을 수 없어요" icon="calendar">
        <NavRow href="/people" title="사람 찾기" icon="users" />
      </Empty>}
  </Screen>;
}

function Compose({ target, purposes }: { target: string; purposes: (keyof typeof directLabel)[] }) {
  const [activity, setActivity] = useState('');
  const [purpose, setPurpose] = useState(purposes[0]);
  const [consent, setConsent] = useState(false);
  const [key] = useState(randomUUID);
  const options = useProposalOptions({});
  const write = useProposalWrite();
  return <>
    <Card>
      <T>두 사람이 같은 시간, 공개 장소와 예상 비용에 동의하면 약속이 확정돼요.</T>
      <ActivitySearch activity={activity} choose={setActivity} />
      <T type="h3">만남 목적</T>
      <Row style={{ flexWrap: 'wrap' }}>{directPurpose.options.filter((item) => purposes.includes(item)).map((item) =>
        <Choice key={item} label={directLabel[item]} active={purpose === item} onPress={() => setPurpose(item)} />)}</Row>
      <Choice label="내가 입력한 조건으로 함께할게요" active={consent} onPress={() => setConsent(!consent)} />
    </Card>
    {options.data && <ProposalTerms venues={options.data.venues} depositAmount={0} label="1:1 제안 보내기"
      busy={write.isPending} blocked={!activity || !consent || !purposes.includes(purpose)}
      submit={(terms) => write.mutate({ action: 'create', body: {
        ...terms, purpose, activity, requestId: key, people: [target], open: false, direct: true, agreed: true,
      } }, { onSuccess: ({ id }) => router.replace({ pathname: '/meeting-proposal/[id]', params: { id } }) })} />}
    {!options.data && options.isPending && <Skeleton />}
    <ErrorText error={write.error ?? options.error} />
    {options.error && <Button label="공개 장소 다시 불러오기" variant="secondary" onPress={() => void options.refetch()} />}
  </>;
}
