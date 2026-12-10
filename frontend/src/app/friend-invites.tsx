import { useLocalSearchParams } from 'expo-router';
import { InviteCard } from '@/features/groups/InviteCard';
import { Empty, ErrorText, Heading, NavRow, Screen, Skeleton } from '@/components/ui';
import { LightningRow, pendingLightning } from '@/features/lightning-meetings/LightningList';
import { useLightningList } from '@/features/lightning-meetings/api';
import { useApp, useData } from '@/lib/api';

export default function FriendInvites() {
  const { kind } = useLocalSearchParams<{ kind?: string }>();
  const lightning = kind === 'lightning';
  const title = lightning ? '받은 번개약속' : '받은 그룹 초대';
  const uid = useApp((state) => state.uid);
  const invites = useData('invites', {}, !lightning, 15000);
  const requests = useLightningList(lightning ? uid ?? undefined : undefined);
  const query = lightning ? requests : invites;
  const items = lightning ? requests.data?.filter(pendingLightning).map((item) => <LightningRow key={item.id} item={item} />) :
    invites.data?.map((invite) => <InviteCard key={invite.id} invite={invite} />);
  return <Screen back pageWidth={660}>
    <Heading title={title} />
    {query.isPending ? <Skeleton /> : query.error ? <ErrorText error={query.error} retry={() => void query.refetch()} /> :
      items?.length ? items : <Empty title={lightning ? '응답할 번개약속이 없어요' : '받은 그룹 초대가 없어요'} icon={lightning ? 'zap' : 'mail'}>
        <NavRow href={lightning ? '/meetings?section=lightning' : '/group-discovery'}
          title={lightning ? '내 번개약속 보기' : '모집 중인 그룹 보기'} icon={lightning ? 'calendar' : 'users'} />
      </Empty>}
  </Screen>;
}
