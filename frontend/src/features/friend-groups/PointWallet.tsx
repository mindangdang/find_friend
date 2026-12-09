import { Badge, Card, ErrorText, Heading, NavRow, Row, Screen, Skeleton, T } from '@/components/ui';
import { sessionTime } from '@/features/experience-programs/contract';
import { useFriendWallet } from './api';

const reasonLabel: Record<string, string> = {
  welcome: '첫 그룹 참여', first: '그룹 첫 대화', restart: '그룹 대화 다시 시작',
  reply: '유효한 답장', exchange: '서로 답장한 대화', proposal: '그룹 활동 제안', vote: '활동 가능 시간 투표',
  confirmed: '활동 일정 확정', attended: '운영자가 확인한 프로그램 참석',
  interest: '그룹원에게 관심 보내기', pair: '2인 활동 제안', program: '특정 그룹원에게 프로그램 제안',
  recall: '공동 참석자에게 관심 보내기', return: '무효 요청 포인트 반환',
};

export function PointLink({ balance }: { balance?: number }) {
  return <NavRow href="/friend-points" title={balance == null ? '내 포인트' : '내 포인트 · ' + balance + 'P'}
    subtitle="잔액과 획득·사용 내역" icon="award" />;
}

export default function PointWallet() {
  const wallet = useFriendWallet();
  return <Screen back pageWidth={720}>
    <Heading title="내 포인트" />
    {wallet.isPending && <Skeleton />}
    <ErrorText error={wallet.error} retry={() => void wallet.refetch()} />
    {wallet.data && <>
      <Card>
        <T type="small">사용 가능한 포인트</T>
        <T type="hero">{wallet.data.balance}P</T>
        <T>그룹에서 대화를 시작하거나 답장하고, 활동을 함께 정하면 하루 최대 {wallet.data.dailyCap}P를 얻어요.</T>
      </Card>
      <Card>
        <Heading title="포인트 사용" />
        <T>그룹원에게 관심 {wallet.data.cost.interest}P · 2인 활동 {wallet.data.cost.pair}P</T>
        <T>특정 그룹원에게 프로그램 제안 {wallet.data.cost.program}P · 공동 참석자에게 관심 {wallet.data.cost.recall}P</T>
      </Card>
      <Heading title="최근 획득·사용 내역" />
      {wallet.data.entries.length === 0 && <T>아직 포인트 내역이 없어요.</T>}
      {wallet.data.entries.map((item) => <Card key={item.id}>
        <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <T>{reasonLabel[item.reason] ?? '포인트 내역'}</T>
          <Badge tone={item.delta > 0 ? 'success' : 'neutral'}>{item.delta > 0 ? '+' : ''}{item.delta}P</Badge>
        </Row>
        <T type="small">{sessionTime(item.at)}</T>
      </Card>)}
    </>}
  </Screen>;
}
