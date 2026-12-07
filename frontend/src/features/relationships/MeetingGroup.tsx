import { Button, Card, ErrorText, NavRow, T } from '@/components/ui';
import { useMeetingGroup, useRelationshipWrite } from './api';

export function MeetingGroup({ id }: { id: string }) {
  const group = useMeetingGroup(id, true);
  const write = useRelationshipWrite();
  if (group.error) return <ErrorText error={group.error} retry={() => void group.refetch()} />;
  const current = group.data;
  if (!current) return null;
  return <Card>
    <T type="h3">이대로 다시 만날까요?</T>
    {current.groupId ? <NavRow href={{ pathname: '/group/[id]', params: { id: current.groupId } }} title="함께 만든 그룹 보기" icon="users" /> :
      <>
        <T>함께 체크인한 사람이 모두 동의하면 다음 만남을 이어갈 그룹을 만들어요.</T>
        <Button label={current.myInterest ? '그룹 참여 의향 취소' : '이 멤버로 다시 모일래요'} icon="users" busy={write.isPending}
          onPress={() => write.mutate({ action: 'group_interest', body: { id, enabled: !current.myInterest } })} />
      </>}
    <ErrorText error={write.error} />
  </Card>;
}
