import { Badge, Button, Card, ErrorText, Heading, NavRow, T } from '@/components/ui';
import { useFriendAction, useFriendGroup, useProgramGroup } from '@/features/friend-groups/api';
import type { ProgramDetail } from './contract';

export function GroupParticipation({ program, room, mayApply }: { program: ProgramDetail; room?: string; mayApply: boolean }) {
  const group = useFriendGroup();
  const read = useProgramGroup(program.id, true);
  const write = useFriendAction();
  const groupRoom = group.error || group.data?.introRequired ? null : group.data?.room;
  if (!groupRoom || read.error || !read.data) return null;
  const connection = read.data.find((item) => item.room === groupRoom);
  if (!connection && !program.available) return null;
  return <Card>
    <Heading title="친구 그룹과 함께하기" subtitle="참가 신청, 동의, 수납과 환불은 개인별로 진행돼요." />
    {connection ? <>
      <T type="small">내 그룹의 참가 확정 {connection.confirmed}명</T>
      {connection.selected && <Badge tone="success">내 그룹에서 함께 참여 선택</Badge>}
      {mayApply && <Button label={connection.selected ? '그룹 참여 표시 취소' : '그룹에서 함께 참여 선택'}
        variant={room === groupRoom && !connection.selected ? 'primary' : 'secondary'} busy={write.isPending}
        onPress={() => write.mutate({ rpc: 'friend_program', action: connection.selected ? 'unselect' : 'select',
          body: { room: groupRoom, id: program.id } })} />}
    </> : <Button label="내 그룹에 프로그램 공유" variant="secondary" busy={write.isPending} onPress={() => write.mutate({
      rpc: 'friend_program', action: 'share', body: { room: groupRoom, id: program.id },
    })} />}
    <ErrorText error={write.error} />
    <NavRow href="/my-group" title="내 그룹 보기" icon="users" />
  </Card>;
}
