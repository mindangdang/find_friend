import { router, useLocalSearchParams } from 'expo-router';
import { View } from 'react-native';
import { Badge, Busy, Button, Card, Choice, colors, Empty, ErrorText, Heading, Icon, Row, Screen, T } from '@/components/ui';
import { useCommand, useData } from '@/lib/api';
import { daysLeft, groupLabels } from '@/lib/format';
import type { Group, Invite, Self } from '@/lib/types';

export default function Groups() {
  const params = useLocalSearchParams<{ view?: string }>();
  const view = params.view === 'invites' ? 'invites' : 'groups';
  const groups = useData<Group[]>('groups', {}, true, 15000);
  const invites = useData<Invite[]>('invites', {}, true, 15000);
  const self = useData<Self>('self', {}, true, 30000);
  const update = useCommand();
  const response = view === 'groups' ? groups : invites;

  return <Screen location={self.data?.region}>
    <Heading title="그룹" subtitle="함께 이야기하고 첫 만남을 준비해요."
      action={<Button label="새 그룹" icon="plus" compact onPress={() => router.push('/create-group')} />} />
    <Row>
      <Choice label="내 그룹" icon="users" active={view === 'groups'} onPress={() => router.setParams({ view: 'groups' })} />
      <Choice label={`받은 초대${invites.data?.length ? ' ' + invites.data.length : ''}`} icon="inbox"
        active={view === 'invites'} onPress={() => router.setParams({ view: 'invites' })} />
    </Row>
    <ErrorText error={update.error} />
    {response.isPending ? <Busy /> : response.error ? <ErrorText error={response.error} retry={() => void response.refetch()} /> : null}
    {view === 'groups' && groups.data && <View style={{ gap: 11 }}>
      {!groups.data.length && <Empty title="아직 가입한 그룹이 없어요" icon="users"><Button variant="secondary" label="추천 친구 보기" onPress={() => router.push('/')} /></Empty>}
      {groups.data.map((group) => {
        const remaining = daysLeft(group.deadline, self.data?.now);
        return <Card key={group.id}>
          <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
            <Badge tone={group.status === 'EXPIRED' ? 'neutral' : 'green'} icon="users">{groupLabels[group.status]}</Badge>
            {remaining !== null && !['VERIFIED','EXPIRED','DISBANDED'].includes(group.status) && <Badge tone="warm" icon="clock">첫 만남 D-{remaining}</Badge>}
          </Row>
          <T type="h3">{group.name}</T>
          {group.description ? <T color={colors.muted}>{group.description}</T> : null}
          <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
            <Row><Icon name="users" size={15} /><T type="caption" color={colors.muted}>구성원 {group.memberCount}명{group.unread ? ` · 읽지 않은 메시지 ${group.unread}개` : ''}</T></Row>
            <Button label="그룹 열기" variant="ghost" compact icon="arrow-right" onPress={() => router.push({ pathname: '/group/[id]', params: { id: group.id } })} />
          </Row>
        </Card>;
      })}
    </View>}
    {view === 'invites' && invites.data && <View style={{ gap: 11 }}>
      {!invites.data.length && <Empty title="받은 초대가 없어요" icon="inbox" />}
      {invites.data.map((invite) => <Card key={invite.id}>
        <Badge icon="users">그룹 초대</Badge><T type="h3">{invite.name}</T>
        <T color={colors.muted}>{invite.sender ?? '그룹 구성원'}님이 초대했어요.</T>
        {invite.description ? <T>{invite.description}</T> : null}
        <Row>
          <Button label="수락" icon="check" busy={update.isPending} onPress={() => update.mutate({ action: 'accept_invite', body: { groupId: invite.id } })} />
          <Button label="거절" variant="ghost" disabled={update.isPending} onPress={() => update.mutate({ action: 'decline_invite', body: { groupId: invite.id } })} />
        </Row>
      </Card>)}
    </View>}
  </Screen>;
}
