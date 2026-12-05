import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { InviteCard } from '@/components/invite-card';
import { InviteToggle, ModeOptions } from '@/components/social-mode';
import { Badge, Button, Card, ErrorText, Heading, Icon, NavRow, Screen, Skeleton, T, useColors } from '@/components/ui';
import { useCommand, useData } from '@/lib/api';
import { useExperienceFlags } from '@/features/activities/api';
import { brandCopy } from '@/lib/config';
import { Explore } from '@/features/discovery/Explore';
import { FriendSituations } from '@/features/situations/FriendSituations';
import { dateLabel } from '@/lib/format';
import type { Self, SocialMode } from '@/lib/types';

export default function Home() {
  const self = useData('self');
  const params = useLocalSearchParams<{ activity?: string; available?: string }>();
  const me = self.data;
  if (!me) return <Screen>{self.error ? <ErrorText error={self.error} retry={() => void self.refetch()} /> : <Skeleton />}</Screen>;
  if (!me.socialMode) return <ChooseMode me={me} />;
  return me.socialMode === 'E' ? <Explore key={me.id + ':' + (params.activity ?? params.available ?? 'all')} me={me} activity={params.activity}
    available={params.available === 'yes'} mode={<ModeLink mode="E" />} /> : <Inbox key={me.id} me={me} />;
}

function ChooseMode({ me }: { me: Self }) {
  const [mode, setMode] = useState<SocialMode | null>(null);
  const save = useCommand();
  return <Screen location={me.region} pageWidth={580}>
    <Heading title={brandCopy.welcomeTitle} subtitle="지금 더 편한 시작 방식을 골라 주세요. 내 정보에서 언제든 바꿀 수 있어요." />
    <ModeOptions value={mode} onChange={setMode} />
    <Button label="이 방식으로 시작" icon="arrow-right" disabled={!mode} busy={save.isPending}
      onPress={() => { if (mode) save.mutate({ action: 'social_preferences', body: { mode } }); }} />
    <ErrorText error={save.error} />
    <NavRow href="/groups" title="가입한 그룹 확인" icon="users" />
  </Screen>;
}

function ModeLink({ mode }: { mode: SocialMode }) {
  const colors = useColors();
  return <Pressable accessibilityRole="button" accessibilityLabel={mode + ' 모드 설정'}
    onPress={() => router.push('/settings?section=social')}
    style={({ pressed }) => [styles.mode, { opacity: pressed ? 0.68 : 1 }]}>
    <View><Badge tone="strong">{mode} 모드</Badge></View>
    <T type="caption" color={colors.textSecondary}>{mode === 'E' ? '먼저 다가가기' : '그룹 찾아보기'}</T>
    <Icon name="chevron-right" size={15} color={colors.textSecondary} />
  </Pressable>;
}

function Inbox({ me }: { me: Self }) {
  const colors = useColors();
  const invites = useData('invites', {}, true, 15000);
  const groups = useData('groups');
  const meetings = useData('meetings');
  const update = useCommand();
  const flags = useExperienceFlags();
  const upcoming = meetings.data?.find((item) => item.status === 'CONFIRMED' && item.startsAt);
  const joined = groups.data?.find((group) => !['EXPIRED', 'DISBANDED'].includes(group.status));
  return <Screen location={me.region}>
    <View style={{ gap: 7 }}>
      <ModeLink mode="I" />
      <FriendSituations me={me} />
      <Card>
        <NavRow href="/story" title="내 스토리" subtitle="지도와 프로필에 24시간 공개" icon="message-circle" />
        <NavRow href="/meeting-intent" title="오늘 뭐 하고 싶어요?" subtitle="만남 의사 표현" icon="clock" />
        <NavRow href={{ pathname: '/meetings', params: { section: 'lightning' } }} title="받은 번개약속 확인" icon="zap" />
      </Card>
      <Heading title="받은 그룹 초대" subtitle={invites.data?.length ? `${invites.data.length}개의 초대가 기다리고 있어요.` : undefined} />
    </View>
    {invites.isPending ? <Skeleton count={2} /> : invites.error ? <ErrorText error={invites.error} retry={() => void invites.refetch()} /> :
      invites.data?.length ? invites.data.map((invite) => <InviteCard key={invite.id} invite={invite} />) :
        <Card style={{ minHeight: 155, justifyContent: 'center' }}>
          <Icon name={me.acceptingInvites ? 'mail' : 'pause-circle'} size={26} />
          <T type="h2">{me.acceptingInvites ? '초대받을 준비가 완료되었어요.' : '새 초대를 잠시 쉬고 있어요.'}</T>
          <T color={colors.textSecondary}>{me.acceptingInvites ? '가까운 E 모드 친구들에게 프로필이 보여요.' : '다시 켜면 가까운 E 모드 친구들에게 프로필이 보여요.'}</T>
        </Card>}
    <Card>
      <InviteToggle value={me.acceptingInvites} disabled={update.isPending}
        onChange={(acceptingInvites) => update.mutate({ action: 'social_preferences', body: { acceptingInvites } })} />
      <ErrorText error={update.error} />
      {flags.data?.availability && me.acceptingInvites && <NavRow href="/availability" title="나 지금 심심해요" subtitle="만날 수 있는 시간을 알려요" icon="clock" />}
      <NavRow href="/settings?section=profile" title="프로필 수정" icon="edit-2" />
      <NavRow href="/settings?section=social" title="직접 친구를 초대하고 싶어요" subtitle="E 모드로 전환할 수 있어요." icon="repeat" />
    </Card>
    <Card>
      <NavRow href={joined ? { pathname: '/group/[id]', params: { id: joined.id } } : '/groups'}
        title="가입한 그룹" subtitle={joined?.name ?? (groups.isPending ? '그룹 확인 중' : groups.error ? '그룹 탭에서 다시 확인해 주세요.' : '가입한 그룹이 여기에 보여요.')} icon="users" />
      <NavRow href={upcoming ? { pathname: '/meeting/[id]', params: { id: upcoming.id } } : '/meetings'}
        title="다가오는 약속" subtitle={upcoming ? `${upcoming.title} · ${dateLabel(upcoming.startsAt)}` :
          meetings.isPending ? '약속 확인 중' : meetings.error ? '약속 탭에서 다시 확인해 주세요.' : '예정된 약속이 없어요.'} icon="calendar" />
    </Card>
  </Screen>;
}

const styles = StyleSheet.create({
  mode: { flexDirection: 'row', alignItems: 'center', gap: 7, minHeight: 48, alignSelf: 'flex-start' },
});
