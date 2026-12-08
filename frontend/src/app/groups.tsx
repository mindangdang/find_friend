import { Link, Redirect, useLocalSearchParams } from 'expo-router';
import { Pressable, View } from 'react-native';
import { Badge, Empty, ErrorText, Heading, Icon, NavRow, Row, Screen, Skeleton, T, useColors } from '@/components/ui';
import { useRecruitment } from '@/features/recruitment/api';
import { useData } from '@/lib/api';
import { daysLeft, groupLabels, timeLabel } from '@/lib/format';
import type { Group } from '@/lib/types';

export default function Groups() {
  const { view } = useLocalSearchParams<{ view?: string }>();
  const groups = useData('groups', {}, true, 15000);
  const self = useData('self');
  const mode = self.data?.socialMode;
  const mine = useRecruitment('mine', {}, mode === 'I');
  const managing = useRecruitment('summary', {}, Boolean(mode));
  const count = mode === 'E' ? managing.data?.pending : mine.data?.filter((item) => ['PENDING', 'APPROVED'].includes(item.status)).length;
  const openGroups = new Set(managing.data?.openGroupIds ?? []);
  const ordered = [...(groups.data ?? [])].sort((a, b) => (b.latestAt ?? '').localeCompare(a.latestAt ?? ''));
  if (view === 'invites') return <Redirect href="/friend-invites?kind=groups" />;
  return <Screen location={self.data?.region}>
    <Heading title="내 그룹" />
    {mode && <NavRow href="/group-applications" title={mode === 'E' ? '받은 가입 신청 확인' : '내 가입 신청 확인'} icon="clipboard"
      subtitle={count ? (mode === 'E' ? `검토할 신청 ${count}건` : `진행 중인 신청 ${count}건`) : undefined} />}
    {groups.isPending ? <Skeleton /> : groups.error ? <ErrorText error={groups.error} retry={() => void groups.refetch()} /> :
      ordered.length ? <View>{ordered.map((group) => <GroupRow key={group.id} group={group} now={self.data?.now}
        recruiting={openGroups.has(group.id)} />)}</View> :
        <Empty title="아직 가입한 그룹이 없어요" icon="users">
          <NavRow href="/connections" title="친구 탭에서 둘러보기" icon="compass" />
        </Empty>}
  </Screen>;
}

function GroupRow({ group, now, recruiting }: { group: Group; now?: string; recruiting: boolean }) {
  const colors = useColors();
  const remaining = daysLeft(group.deadline, now);
  return <Link href={{ pathname: '/group/[id]', params: { id: group.id } }} asChild>
    <Pressable accessibilityLabel={`${group.name}, 구성원 ${group.memberCount}명${recruiting ? ', 모집 중' : ''}${group.unread ? ', 읽지 않은 메시지 ' + group.unread + '개' : ''}`}>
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
            {recruiting && <Badge tone="strong">모집 중</Badge>}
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
