import { View } from 'react-native';
import { Avatar } from '@/components/photos';
import { Badge, Button, Card, Empty, ErrorText, NavRow, Row, Skeleton, T } from '@/components/ui';
import { experienceHref, money, sessionTime } from '@/features/experience-programs/contract';
import { useJointRequests, useJointWrite } from './api';

const stateLabel = {
  PENDING: '상대 응답 대기', ACCEPTED: '개별 참가 조건 확인 중', CONFIRMED: '두 사람 참가 확정',
  DECLINED: '거절됨', WITHDRAWN: '철회됨', UNAVAILABLE: '공동 참여 불가',
};

export function JointRequestCards() {
  const requests = useJointRequests();
  const items = requests.isError ? undefined : requests.data;

  return <>
    {requests.isPending && <Skeleton />}
    <ErrorText error={requests.error} retry={() => void requests.refetch()} />
    {items?.length === 0 && <Empty title="아직 주고받은 공동 참여 요청이 없어요" icon="calendar" />}
    {items?.map((request) => <JointRequestCard key={request.id} request={request} />)}
  </>;
}

function JointRequestCard({ request }: { request: NonNullable<ReturnType<typeof useJointRequests>['data']>[number] }) {
  const write = useJointWrite();
  const { id, peer, photo, title, startsAt, venue, price, mode, state, incoming } = request;
  const pending = state === 'PENDING';
  const confirmed = state === 'CONFIRMED';
  const accepted = state === 'ACCEPTED';
  const change = (action: 'accept' | 'decline' | 'withdraw') => write.mutate({ action, body: { id } });

  return <Card>
    <Row>
      <Avatar path={photo} name={peer} size={48} />
      <View style={{ flex: 1, gap: 3 }}>
        <T type="h3">{peer}</T>
        <T type="small">{incoming ? '받은 요청' : '보낸 요청'}</T>
      </View>
    </Row>
    <Badge>{pending && incoming ? '내 응답 대기' : stateLabel[state]}</Badge>
    <NavRow href={experienceHref(request.cohort)} title={title} icon="calendar"
      subtitle={[startsAt && sessionTime(startsAt), venue, '1인 ' + money(price)].filter(Boolean).join(' · ')} />
    {(pending || accepted) && <T type="small">
      {mode === 'REQUIRED' ? '두 사람의 개별 참가 조건이 모두 충족되면 함께 확정돼요.' : '동반 참여를 희망해요. 승인과 결제는 각자 진행해요.'}
    </T>}
    {pending && incoming && <Row style={{ flexWrap: 'wrap', gap: 8 }}>
      <Button label="조건을 확인하고 같이 참여하기" compact busy={write.isPending} onPress={() => change('accept')} />
      <Button label="제안 거절" compact variant="secondary" disabled={write.isPending} onPress={() => change('decline')} />
    </Row>}
    {accepted && <NavRow href={experienceHref(request.cohort)} title="내 참가 절차 확인" icon="calendar" />}
    {(pending && !incoming || accepted || confirmed) &&
      <Button label={pending ? '제안 철회' : '공동 신청 취소'} variant="secondary" compact
        busy={write.isPending} onPress={() => change('withdraw')} />}
    {state === 'UNAVAILABLE' && <T type="small">프로그램 상세에서 개별 신청 가능 여부를 확인할 수 있어요.</T>}
    <ErrorText error={write.error} />
  </Card>;
}
