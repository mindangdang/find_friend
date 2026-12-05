import { Link, router, useLocalSearchParams } from 'expo-router';
import { Pressable, View } from 'react-native';
import { InviteCard } from '@/components/invite-card';
import { Badge, Button, Choice, Empty, ErrorText, Heading, Icon, NavRow, Row, Screen, Skeleton, T, useColors } from '@/components/ui';
import { useData } from '@/lib/api';
import { daysLeft, groupLabels, timeLabel } from '@/lib/format';
import type { Group } from '@/lib/types';

export default function Groups() {
  const params = useLocalSearchParams<{ view?: string }>();
  const viewingInvites = params.view === 'invites';
  const groups = useData('groups', {}, true, 15000);
  const invites = useData('invites', {}, true, 15000);
  const self = useData('self');
  const response = viewingInvites ? invites : groups;
  const ordered = [...(groups.data ?? [])].sort((a, b) => (b.latestAt ?? '').localeCompare(a.latestAt ?? ''));
  return <Screen location={self.data?.region}>
    <Heading title="그룹" />
    <Row style={{ flexWrap: 'wrap' }}>
      <Choice label="내 그룹" active={!viewingInvites} onPress={() => router.setParams({ view: 'groups' })} />
      <Choice label={`받은 초대${invites.data?.length ? ' ' + invites.data.length : ''}`} active={viewingInvites}
        onPress={() => router.setParams({ view: 'invites' })} />
    </Row>
    {self.data?.socialMode === 'I' && <Row style={{ flexWrap: 'wrap' }}>
      <Button label="모집 중인 그룹 보기" variant="secondary" compact onPress={() => router.push('/group-discovery')} />
      <Button label="내 가입 신청 확인" variant="ghost" compact onPress={() => router.push('/group-applications')} />
    </Row>}
    {self.data?.socialMode === 'E' && <NavRow href="/group-applications" title="받은 가입 신청 확인" icon="clipboard" />}
    {response.isPending ? <Skeleton /> : response.error ? <ErrorText error={response.error} retry={() => void response.refetch()} /> :
      viewingInvites ? invites.data?.length ? invites.data.map((invite) => <InviteCard key={invite.id} invite={invite} />) :
        <Empty title="받은 초대가 없어요" icon="mail" /> :
        ordered.length ? <View>{ordered.map((group) => <GroupRow key={group.id} group={group} now={self.data?.now} />)}</View> :
          <Empty title="아직 가입한 그룹이 없어요" icon="users">
            {self.data?.socialMode === 'E' && <Button variant="secondary" label="초대할 친구 보기" onPress={() => router.push('/')} />}
          </Empty>}
  </Screen>;
}

function GroupRow({ group, now }: { group: Group; now?: string }) {
  const colors = useColors();
  const remaining = daysLeft(group.deadline, now);
  return <Link href={{ pathname: '/group/[id]', params: { id: group.id } }} asChild>
    <Pressable accessibilityLabel={`${group.name}, 구성원 ${group.memberCount}명${group.unread ? ', 읽지 않은 메시지 ' + group.unread + '개' : ''}`}>
      {({ pressed }) => <Row style={{ alignItems: 'flex-start', gap: 11, paddingVertical: 14, borderBottomWidth: 1,
        borderBottomColor: colors.border, opacity: pressed ? 0.65 : 1 }}>
        <View style={{ width: 47, height: 47, borderRadius: 13, backgroundColor: colors.surfaceSubtle, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="users" size={20} />
        </View>
        <View style={{ flex: 1, gap: 4 }}>
          <T type="h3">{group.name}</T>
          <T type="small" color={colors.textSecondary} numberOfLines={2}>{group.latestMessage || group.description || '첫 대화를 기다리고 있어요.'}</T>
          <Row style={{ flexWrap: 'wrap', gap: 5 }}>
            <Badge>{groupLabels[group.status]} · {group.memberCount}명</Badge>
            {remaining !== null && !['VERIFIED', 'EXPIRED', 'DISBANDED'].includes(group.status) &&
              <Badge tone="attention" icon="clock">첫 만남 D-{remaining}</Badge>}
            {group.status === 'FORMING' && group.pendingCount > 0 && <Badge icon="mail">{group.pendingCount}명 응답 대기</Badge>}
          </Row>
        </View>
        <View style={{ gap: 5, alignItems: 'flex-end' }}>
          {group.latestAt ? <T type="caption" color={colors.textSecondary}>{timeLabel(group.latestAt)}</T> : null}
          {group.unread > 0 && <Badge tone="strong">{group.unread}</Badge>}
          <Icon name="chevron-right" size={16} />
        </View>
      </Row>}
    </Pressable>
  </Link>;
}
