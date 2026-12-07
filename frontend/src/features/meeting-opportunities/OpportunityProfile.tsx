import { router } from 'expo-router';
import { Avatar } from '@/components/photos';
import { Badge, Button, Card, Empty, ErrorText, Heading, NavRow, Row, Screen, Skeleton, T } from '@/components/ui';
import { StoryPreview } from '@/features/social-stories/StoryPreview';
import { usePeerStory } from '@/features/social-stories/api';
import { useCommand } from '@/lib/api';
import { idSchema } from '@/infrastructure/supabase/contracts';
import { useOpportunityProfile } from './api';
import { purposeLabel } from './Discovery';

export function OpportunityProfile({ id }: { id: string }) {
  const profile = useOpportunityProfile(id);
  const valid = idSchema.safeParse(id).success;
  const peer = usePeerStory(valid ? id : '', true);
  const block = useCommand();
  const person = profile.data;
  return <Screen back pageWidth={630}>
    {!valid || (!profile.isPending && !profile.error && !person) ? <Empty title="열 수 없는 프로필이에요" icon="user" /> : null}
    {valid && profile.isPending && <Skeleton count={2} />}
    <ErrorText error={profile.error} retry={() => void profile.refetch()} />
    {person && <>
      <Row><Avatar path={person.photo} name={person.nickname} size={78} /><Heading title={person.nickname} subtitle={person.region} /></Row>
      <Row style={{ flexWrap: 'wrap' }}><Badge icon="shield">본인·얼굴 인증 완료</Badge>
        {person.minutes != null && <Badge icon="map-pin">대중교통 약 {person.minutes}분</Badge>}</Row>
      {person.bio ? <T>{person.bio}</T> : null}
      <Row style={{ flexWrap: 'wrap' }}>{person.interests.map((item) => <Badge key={item}>{item}</Badge>)}</Row>
      <T type="h2" accessibilityRole="header">함께할 활동</T>
      {person.opportunities.flatMap(({ offers }) => offers).map((offer) => <Card key={offer.id}>
        <T type="h3">{offer.title}</T>
        <T>{purposeLabel(offer.purpose)} · {offer.minPeople}~{offer.maxPeople}명 희망</T>
        <T type="small">{offer.region ?? '장소 미정'} · {offer.budgetMax == null ? '예산 미정' : `최대 ${offer.budgetMax.toLocaleString('ko-KR')}원 희망`}</T>
        {offer.activities.filter((item) => item.id && !item.custom && (offer.activities.length === 1 || offer.combination === 'any'))
          .map((activity) => <NavRow key={activity.id} title={activity.label + ' 함께하기'} icon="calendar"
            href={{ pathname: '/meeting-opportunities', params: { person: id, activity: activity.id, purpose: offer.purpose } }} />)}
      </Card>)}
      {person.otherActivities && <NavRow href={{ pathname: '/meeting-opportunities', params: { person: id } }}
        title="다른 활동 제안하기" icon="plus-circle" />}
      {peer.data && <Card><StoryPreview story={peer.data} target={id} v7 /></Card>}
      <Row style={{ flexWrap: 'wrap' }}>
        <Button label="차단" variant="ghost" compact busy={block.isPending} onPress={() => block.mutate({ action: 'block', body: { userId: id } },
          { onSuccess: () => router.replace('/') })} />
        <Button label="신고" variant="ghost" compact icon="flag" onPress={() => router.push({ pathname: '/report', params: { userId: id } })} />
      </Row>
      <ErrorText error={block.error} />
    </>}
  </Screen>;
}
