import { Redirect, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import Discovery from '@/features/meeting-opportunities/Discovery';
import { v7Enabled } from '@/features/meeting-opportunities/config';
import { ModeOptions } from '@/components/social-mode';
import { Button, Card, ErrorText, Heading, NavRow, Screen, Skeleton } from '@/components/ui';
import { useLightningList } from '@/features/lightning-meetings/api';
import { pendingLightning } from '@/features/lightning-meetings/LightningList';
import { FriendSituations } from '@/features/situations/FriendSituations';
import { useCommand, useData } from '@/lib/api';
import { brandCopy } from '@/lib/config';
import type { Self, SocialMode } from '@/lib/types';

import { v81Enabled } from '@/features/experience-programs/contract';
import ProgramCatalog from '@/features/experience-programs/ProgramCatalog';

export default function Home() {
  return v81Enabled ? <ProgramCatalog mode="discover" /> : v7Enabled ? <Discovery /> : <LegacyHome />;
}

function LegacyHome() {
  const self = useData('self');
  const { activity, available } = useLocalSearchParams<{ activity?: string; available?: string }>();
  const me = self.data;
  if (!me) return <Screen>{self.error ? <ErrorText error={self.error} retry={() => void self.refetch()} /> : <Skeleton />}</Screen>;
  if (!me.socialMode) return <ChooseMode me={me} />;
  if (me.socialMode === 'E' && (activity || available === 'yes')) {
    return <Redirect href={{ pathname: '/friends', params: { activity, available } }} />;
  }
  return <FriendHome key={me.id} me={me} />;
}

function FriendHome({ me }: { me: Self }) {
  const groups = useData('invites', {}, true, 15000);
  const lightning = useLightningList(me.id);
  const count = (value: number | undefined) => value === undefined ? undefined : value ? value + '건 대기 중' : '대기 중인 초대 없음';
  return <Screen location={me.region} pageWidth={720}>
    <FriendSituations me={me} />
    {me.socialMode === 'E'
      ? <NavRow href="/friends" title="가까운 친구 지도 열기" icon="map" />
      : <NavRow href="/story" title="스토리 올리기" icon="message-circle" />}
    <Card style={{ gap: 0 }}>
      <NavRow href="/friend-invites?kind=groups" title="받은 그룹 초대" subtitle={count(groups.data?.length)} icon="mail" />
      <NavRow href="/friend-invites?kind=lightning" title="받은 번개약속"
        subtitle={count(lightning.data?.filter(pendingLightning).length)} icon="zap" />
    </Card>
  </Screen>;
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
