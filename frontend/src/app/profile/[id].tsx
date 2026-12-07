import { OpportunityProfile } from '@/features/meeting-opportunities/OpportunityProfile';
import { IntentSummary } from '@/features/meeting-intents/IntentSummary';
import { ProfileDetails } from '@/features/social-profile/ProfileDetails';
import { router, useLocalSearchParams } from 'expo-router';
import { feedback } from '@/design/theme';
import { Avatar } from '@/components/photos';
import { Badge, Busy, Button, Card, Empty, ErrorText, Heading, Row, Screen, T } from '@/components/ui';
import { useApp, useCommand, useData } from '@/lib/api';

export default function ProfileDetail() {
  const { id, v7 } = useLocalSearchParams<{ id: string; v7?: string }>();
  return v7 === '1' ? <OpportunityProfile id={id} /> : <LegacyProfile id={id} />;
}

function LegacyProfile({ id }: { id: string }) {
  const person = useData('profile', { id }, Boolean(id));
  const selected = useApp((state) => state.selected);
  const toggle = useApp((state) => state.toggle);
  const update = useCommand();
  if (person.isPending) return <Screen back><Busy /></Screen>;
  if (person.error) return <Screen back><ErrorText error={person.error} retry={() => void person.refetch()} /></Screen>;
  if (!person.data) return <Screen back><Empty title="열 수 없는 프로필이에요" icon="user" /></Screen>;
  const item = person.data;
  const chosen = selected.some((entry) => entry.id === item.id);
  return <Screen back>
    <Heading title={item.nickname} subtitle={`${item.age}세 · ${item.region}${item.minutes === null ? '' : ` · 대중교통 ${item.minutes}분 이내`}`} />
    <Card>
      <Avatar path={item.photo} name={item.nickname} size={124} />
      <Badge icon="check-circle">본인·얼굴 인증 완료</Badge>
      <T>{item.bio || '등록된 자기소개가 없어요.'}</T>
      <Row style={{ flexWrap: 'wrap' }}>{item.interests.map((interest) => <Badge tone={item.commonInterests.includes(interest) ? 'strong' : 'neutral'} key={interest}>{interest}</Badge>)}</Row>
      {item.inviteEligible && <Button label={chosen ? '초대 선택 취소' : '초대할 친구에 추가'} icon={chosen ? 'check' : 'user-plus'}
        disabled={!chosen && selected.length >= 5} onPress={() => { feedback(); toggle(item); }} />}
      <Row>
        <Button label="차단" variant="ghost" compact busy={update.isPending} onPress={() => update.mutate({ action: 'block', body: { userId: id } },
          { onSuccess: () => { if (chosen) toggle(item); router.replace('/'); } })} />
        <Button label="신고" variant="ghost" compact icon="flag" onPress={() => router.push({ pathname: '/report', params: { userId: id } })} />
      </Row>
      <ErrorText error={update.error} />
    </Card>
    {item.intents?.length ? <Card><IntentSummary items={item.intents} /></Card> : null}
    <ProfileDetails id={item.id} canInvite={item.inviteEligible} />
  </Screen>;
}
