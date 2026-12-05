import { Badge, Button, Card, Empty, ErrorText, Heading, NavRow, Screen, Skeleton, T, useColors } from '@/components/ui';
import { useApp, useData } from '@/lib/api';
import { dateLabel } from '@/lib/format';
import { useRecruitment, useRecruitmentWrite } from './api';
import { statusLabels, type Application } from './contract';

export function ApplicationStatus({ item }: { item: Application }) {
  const colors = useColors();
  const withdraw = useRecruitmentWrite('withdraw');
  return <>
    <Badge tone={item.status === 'APPROVED' || item.status === 'JOINED' ? 'strong' : 'neutral'}>{statusLabels[item.status]}</Badge>
    {(item.status === 'PENDING' || item.status === 'APPROVED') && <>
      <T type="small" color={colors.textSecondary}>{dateLabel(item.expiresAt)}까지 {item.status === 'PENDING' ? '검토할 수 있어요.' : '초대를 수락할 수 있어요.'}</T>
      <Button label="신청 철회" variant="secondary" compact busy={withdraw.isPending}
        onPress={() => withdraw.mutate({ applicationId: item.id })} />
      <ErrorText error={withdraw.error} />
    </>}
    {item.status === 'APPROVED' && <NavRow href="/friend-invites?kind=groups" title="받은 초대 확인" icon="mail" />}
    {item.status === 'JOINED' && <NavRow href={{ pathname: '/group/[id]', params: { id: item.groupId } }} title="내 그룹 열기" icon="users" />}
    {['DECLINED', 'EXPIRED', 'INVALIDATED', 'WITHDRAWN'].includes(item.status) &&
      <NavRow href="/group-discovery" title="다른 그룹 살펴보기" icon="compass" />}
  </>;
}

export default function Applications() {
  const uid = useApp((state) => state.uid);
  const self = useData('self');
  const manager = self.data?.socialMode === 'E';
  const groups = useData('groups', {}, manager);
  const mine = useRecruitment('mine', {}, Boolean(self.data));
  const managed = groups.data?.filter((group) => group.creator === uid && !['EXPIRED', 'DISBANDED'].includes(group.status)) ?? [];
  const history = mine.data?.map((item) => <Card key={item.id}>
    <T type="h3" accessibilityRole="header">{item.groupName}</T>
    <ApplicationStatus item={item} />
  </Card>);
  return <Screen back pageWidth={720}>
    <Heading title={manager ? '받은 가입 신청' : '내 가입 신청'} />
    {self.isPending ? <Skeleton /> : self.error ? <ErrorText error={self.error} retry={() => void self.refetch()} /> :
      manager ? <>
        {groups.isPending ? <Skeleton /> : groups.error ? <ErrorText error={groups.error} retry={() => void groups.refetch()} /> :
          managed.length ? managed.map((group) => <NavRow key={group.id}
            href={{ pathname: '/group-recruitment-settings/[id]', params: { id: group.id } }}
            title={group.name} subtitle="모집 설정과 신청 검토" icon="users" />) : <Empty title="관리하는 그룹이 없어요" icon="users" />}
        <NavRow href="/groups" title="내 그룹 보기" icon="users" />
        {history?.length ? <><T type="h2">이전에 보낸 가입 신청</T>{history}</> : null}
      </> : <>
        {mine.isPending ? <Skeleton /> : mine.error ? <ErrorText error={mine.error} retry={() => void mine.refetch()} /> :
          history?.length ? history : <Empty title="아직 가입 신청이 없어요" icon="clipboard">
            <NavRow href="/group-discovery" title="모집 중인 그룹 보기" icon="compass" />
          </Empty>}
      </>}
  </Screen>;
}
