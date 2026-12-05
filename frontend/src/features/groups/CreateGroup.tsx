import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { Avatar } from '@/components/photos';
import { Badge, Button, Card, Empty, ErrorText, Field, Heading, Row, Screen, Skeleton, T, useColors } from '@/components/ui';
import { useActivity, useExperienceWrite, type Activity } from '@/features/activities/api';
import { feedback } from '@/design/theme';
import { useApp, useCommand, useData } from '@/lib/api';
import { GroupPreflight, useGroupPreflight } from './preflight';

export default function CreateGroup() {
  const { activity } = useLocalSearchParams<{ activity?: string }>();
  const detail = useActivity(activity);
  if (activity && detail.isFetching && !detail.data) return <Screen back><Skeleton /></Screen>;
  if (activity && !detail.data) return <Screen back><Empty title="이 활동의 그룹을 만들 수 없어요" /><ErrorText error={detail.error} /></Screen>;
  return <GroupForm key={activity || 'general'} activity={detail.data ?? undefined} />;
}

function GroupForm({ activity }: { activity?: Activity }) {
  const colors = useColors();
  const me = useData('self');
  const selected = useApp((state) => state.selected);
  const intent = useApp((state) => state.intentSelection);
  const clear = useApp((state) => state.clear);
  const update = useCommand();
  const catalog = useExperienceWrite('experience_catalog_write');
  const [name, setName] = useState(() => activity?.title.slice(0, 50) ?? `${me.data?.region ?? '동네'} 친구 모임`);
  const [description, setDescription] = useState(activity?.summary.slice(0, 250) ?? '');
  const [sent, setSent] = useState<{ id: string; count: number }>();

  const preflight = useGroupPreflight(selected.map((person) => person.id),
    !sent && me.data?.socialMode === 'E' && selected.length >= 2, undefined, intent);
  const ready = !preflight.error && preflight.data?.state === 'ready';

  if (sent) return <Screen back pageWidth={565}>
    <Badge tone="strong" icon="check">초대 발송 완료</Badge>
    <Heading title={`친구 ${sent.count}명에게 초대를 보냈어요.`} subtitle="나를 포함해 3명이 모이면 단체 채팅을 시작할 수 있어요." />
    <Button label="초대 현황 보기" icon="arrow-right" onPress={() => router.replace({ pathname: '/group/[id]', params: { id: sent.id } })} />
    <Button label="홈으로 돌아가기" variant="ghost" onPress={() => router.dismissTo('/')} />
  </Screen>;

  if (me.isPending) return <Screen back><Skeleton /></Screen>;
  if (me.error) return <Screen back><ErrorText error={me.error} retry={() => void me.refetch()} /></Screen>;
  if (me.data?.socialMode !== 'E' || selected.length < 2) return <Screen back pageWidth={565}>
    <Heading title="새 그룹 만들기" />
    <Empty title={me.data?.socialMode === 'E' ? '친구를 2명 이상 골라 주세요' : 'E 모드에서 그룹을 만들 수 있어요'} icon="users">
      <Button label={me.data?.socialMode === 'E' ? '친구 선택하기' : '친구 모드 설정'} onPress={() => me.data?.socialMode === 'E' ?
        router.dismissTo({ pathname: '/', params: { activity: activity?.id } }) : router.replace('/settings?section=social')} />
    </Empty>
  </Screen>;

  function submit() {
    if (!ready) return;
    const body = { name, description, invitees: selected.map((person) => person.id) };
    const onSuccess = ({ id }: { id?: string }) => {
      if (!id) return;
      setSent({ id, count: selected.length });
      clear();
      feedback('success');
    };
    if (activity) catalog.mutate({ action: 'create_group', body: { ...body, id: activity.id } }, { onSuccess, onError: () => void preflight.refetch() });
    else update.mutate({ action: 'create_group', body: { ...body, intent } }, { onSuccess, onError: () => void preflight.refetch() });
  }

  return <Screen back pageWidth={565} dock={<Button label="그룹 초대 보내기" icon="send" busy={update.isPending || catalog.isPending}
    disabled={!name.trim() || !ready} onPress={submit} />}>
    <Heading title="새 그룹 만들기" subtitle={activity?.title ?? preflight.data?.intentPlan?.label ?? '친구들에게 어떤 모임인지 알려주세요.'} />
    <Card>
      <Row style={{ justifyContent: 'space-between' }}>
        <T type="h3">초대할 친구</T><Badge tone="strong">{selected.length}명</Badge>
      </Row>
      <Row style={{ flexWrap: 'wrap', gap: 12 }}>
        {selected.map((person) => <View key={person.id} style={{ alignItems: 'center', gap: 5, width: 70 }}>
          <Avatar name={person.nickname} path={person.photo} size={44} />
          <T type="caption" numberOfLines={1}>{person.nickname}</T>
        </View>)}
      </Row>
      <T type="caption" color={colors.textSecondary}>나를 포함해 3~6명이 함께할 수 있어요.</T>
      <GroupPreflight check={preflight} />
    </Card>
    <Field label="그룹 이름" placeholder="예: 주말 카페 산책" value={name} maxLength={50} onChangeText={setName} />
    <Field label="그룹 소개 (선택)" placeholder="예: 연남동에서 한 시간 정도 함께 걸어요." value={description}
      onChangeText={setDescription} maxLength={250} multiline />
    <ErrorText error={update.error ?? catalog.error} />
  </Screen>;
}
