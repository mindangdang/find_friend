import { router, useLocalSearchParams } from 'expo-router';
import { Avatar } from '@/components/photos';
import { Badge, Busy, Button, Card, Empty, ErrorText, Heading, Row, Screen, T } from '@/components/ui';
import { useApp, useCommand, useData } from '@/lib/api';
import type { Person } from '@/lib/types';

export default function ProfileDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const person = useData<Person | null>('profile', { id }, Boolean(id));
  const selected = useApp((state) => state.selected);
  const toggle = useApp((state) => state.toggle);
  const update = useCommand();
  if (person.isPending) return <Screen back><Busy /></Screen>;
  if (person.error) return <Screen back><ErrorText error={person.error} retry={() => void person.refetch()} /></Screen>;
  if (!person.data) return <Screen back><Empty title="열 수 없는 프로필이에요" icon="user" /></Screen>;
  const item = person.data;
  return <Screen back>
    <Heading title={item.nickname} subtitle={`${item.age}세 · ${item.region} · 대중교통 ${item.minutes}분`} />
    <Card>
      <Avatar path={item.photo} name={item.nickname} size={124} />
      <Badge icon="check-circle">본인·얼굴 인증 완료</Badge>
      <T>{item.bio || '등록된 자기소개가 없어요.'}</T>
      <Row style={{ flexWrap: 'wrap' }}>{item.interests.map((interest) => <Badge tone={item.commonInterests.includes(interest) ? 'green' : 'neutral'} key={interest}>{interest}</Badge>)}</Row>
      <Button label={selected.includes(id) ? '초대 선택 취소' : '그룹에 초대'} icon="user-plus" onPress={() => toggle(id)} />
      <Row>
        <Button label="차단" variant="ghost" compact busy={update.isPending} onPress={() => update.mutate({ action: 'block', body: { userId: id } },
          { onSuccess: () => { if (selected.includes(id)) toggle(id); router.replace('/'); } })} />
        <Button label="신고" variant="ghost" compact icon="flag" onPress={() => router.push({ pathname: '/report', params: { userId: id } })} />
      </Row>
      <ErrorText error={update.error} />
    </Card>
  </Screen>;
}
