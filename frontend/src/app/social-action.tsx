import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Empty, NavRow, Screen, Skeleton } from '@/components/ui';
import { EligiblePeerPicker, type EligiblePeer } from '@/features/activity-connections/EligiblePeerPicker';
import { InterestMessageComposer } from '@/features/activity-connections/InterestMessageComposer';
import { useFriendGroup } from '@/features/friend-groups/api';
import { idSchema } from '@/infrastructure/supabase/contracts';
import { useApp } from '@/lib/api';
import { socialSource, type SocialSource } from '@/lib/product-observation';

export default function SocialActionRoute() {
  const params = useLocalSearchParams();
  const uid = useApp((state) => state.uid);
  const intent = params.intent === 'joint' ? 'joint' : 'interest';
  const peer = idSchema.safeParse(params.peer).data;
  const source = socialSource(params.source) ?? 'home';
  return <Screen back pageWidth={640}>
    <SocialAction key={JSON.stringify([uid, intent, peer, source])} intent={intent} peer={peer} source={source} />
  </Screen>;
}

function SocialAction({ intent, peer, source }: { intent: 'interest' | 'joint'; peer?: string; source: SocialSource }) {
  const [selected, setSelected] = useState<EligiblePeer>();
  const direct = Boolean(peer && intent === 'interest');
  const group = useFriendGroup(direct || selected?.scope === 'friend_group');
  const status = group.error ? undefined : group.data;
  const member = status?.state === 'ACTIVE' && !status.introRequired && status.room
    ? status.members.find((person) => person.id === peer && (person.receive || person.connected)) : undefined;
  const intro = status?.intro.find((person) => person.id === peer);

  if (direct && group.isPending) return <Skeleton />;
  if (direct && !member) return <Empty title="현재 이 그룹원에게 메시지를 작성할 수 없어요">
    <NavRow href="/" title="홈으로 돌아가기" icon="home" />
  </Empty>;
  if (member && status?.room) return <InterestMessageComposer peer={member.id} nickname={member.name} photo={intro?.photo}
    scope="friend_group" context={status.room} source={source} onCancel={() => router.back()} />;
  if (selected?.scope === 'friend_group' && status?.state === 'ACTIVE' && !status.introRequired
    && status.room === selected.scopeId && status.members.some((person) => person.id === selected.id && person.receive)) return <InterestMessageComposer peer={selected.id} nickname={selected.nickname} photo={selected.photo}
    scope={selected.scope} context={selected.scopeId} source={source} onCancel={() => setSelected(undefined)} />;
  return <EligiblePeerPicker intent={intent} choose={(person) => {
    if (intent === 'interest') setSelected(person);
    else router.push({ pathname: '/activities', params: { peer: person.id, scope: person.scope, scopeId: person.scopeId, source } });
  }} />;
}
