import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { Badge, Button, Card, Choice, ErrorText, Skeleton, Row, T, useColors } from '@/components/ui';
import { dateLabel } from '@/lib/format';
import { useApp } from '@/lib/api';
import { usePeerStory } from '@/features/social-stories/api';
import { StoryPreview } from '@/features/social-stories/StoryPreview';
import type { Trust } from './contract';
import { useOwnSocialProfile, useSocialProfile, useWishlist } from './api';
import { lifestyleFields, lifestyleLabel } from './lifestyle';

function TrustCard({ trust }: { trust: Trust }) {
  const [expanded, setExpanded] = useState(false);
  const colors = useColors();
  return <Card>
    <T type="h3">실제로 만난 기록</T>
    <Row style={{ flexWrap: 'wrap' }}>
      {trust.identity && <Badge icon="shield" tone="success">본인 인증</Badge>}
      {trust.face && <Badge icon="user-check" tone="success">얼굴 인증</Badge>}
    </Row>
    {trust.meetings > 0 ? <>
      <T>검증된 만남 {trust.meetings}회 · 다시 만난 약속 {trust.repeats}회</T>
      {trust.recent && <T type="small" color={colors.textSecondary}>최근 30일 안에 검증된 만남이 있어요.</T>}
    </> : <T color={colors.textSecondary}>아직 검증된 만남 기록이 없어요.</T>}
    {trust.rate !== null && <T>약속 이행률 {trust.rate}%</T>}
    <Button label={expanded ? '집계 기준 닫기' : '어떤 기록이 포함되나요?'} variant="ghost" compact
      onPress={() => setExpanded((value) => !value)} />
    {expanded && <T type="small" color={colors.textSecondary}>서버에서 개인 참석이 확인된 정규 약속을 세어요. 검증된 친구를 다시 만난 약속은 한 번씩 세어요. 참석 또는 확정 노쇼가 5건 이상이면 약속 이행률이 표시돼요. 사전 취소, GPS 검토, 환불 검토, 이의제기 중인 약속과 번개약속은 제외돼요.</T>}
  </Card>;
}

export function LifestyleSettings() {
  const colors = useColors();
  const { result, save } = useOwnSocialProfile();
  const [expanded, setExpanded] = useState<string>();
  const profile = result.data;
  if (result.isPending) return <Skeleton />;
  if (result.error || !profile) return <ErrorText error={result.error} retry={() => void result.refetch()} />;
  return <>
    <TrustCard trust={profile.trust} />
    {Object.entries(lifestyleFields).map(([key, field]) => {
      const stored = profile.lifestyle.find((entry) => entry.key === key);
      return <Card key={key}>
        <Button label={field.label} variant="ghost" icon={expanded === key ? 'chevron-up' : 'chevron-down'}
          onPress={() => { save.reset(); setExpanded(expanded === key ? undefined : key); }} />
        <T type="small" color={colors.textSecondary}>{stored ? `${lifestyleLabel(key, stored.value)} · ${stored.public ? '친구에게 공개' : '나만 보기'}` : '미입력'}</T>
        {expanded === key && <>
          <Row style={{ flexWrap: 'wrap' }}>{Object.entries(field.choices).map(([value, label]) =>
            <Choice key={value} label={label} active={stored?.value === value} onPress={() => {
              if (!save.isPending) save.mutate({ key, value, public: stored?.public ?? false });
            }} />)}</Row>
          {stored && <Row style={{ flexWrap: 'wrap' }}>
            <Button label={stored.public ? '나만 보기로 변경' : '친구에게 공개'} variant="secondary" compact
              disabled={save.isPending} onPress={() => save.mutate({ key, value: stored.value, public: !stored.public })} />
            <Button label="항목 지우기" variant="ghost" compact disabled={save.isPending} onPress={() => save.mutate({ key, value: null })} />
          </Row>}
          <ErrorText error={save.error} />
        </>}
      </Card>;
    })}
  </>;
}

export function ProfileDetails({ id, canInvite }: { id: string; canInvite: boolean }) {
  const colors = useColors();
  const result = useSocialProfile(id);
  const story = usePeerStory(id);
  const [full, setFull] = useState(false);
  const wishlist = useWishlist(id, full);
  const details = result.data;
  const entries = wishlist.data?.pages.flatMap((page) => page?.items ?? []) ?? [];
  if (result.isPending) return <Skeleton />;
  if (result.error) return <ErrorText error={result.error} retry={() => void result.refetch()} />;
  if (!details) return null;
  return <>
    {story.data && <Card>
      <StoryPreview story={story.data} target={id} />
      <T type="caption" color={colors.textSecondary}>{dateLabel(story.data.expiresAt)}까지 공개</T>
    </Card>}
    {details.lifestyle.length > 0 && <Card>
      <T type="h3">생활 패턴</T>
      <Row style={{ flexWrap: 'wrap' }}>{details.lifestyle.map((item) => <Badge key={item.key}
        icon={item.common ? 'check' : undefined} tone={item.common ? 'strong' : 'neutral'}>
        {lifestyleLabel(item.key, item.value) ?? item.value}
      </Badge>)}</Row>
    </Card>}
    <TrustCard trust={details.trust} />
    {wishlist.error ? <ErrorText error={wishlist.error} retry={() => void wishlist.refetch()} /> : entries.length > 0 && <Card>
      <T type="h3">공개 위시리스트</T>
      {entries.map((item) => <View key={item.id} style={{ gap: 5, paddingVertical: 10, borderBottomWidth: 1, borderColor: colors.border }}>
        <Row style={{ flexWrap: 'wrap' }}><Badge>{item.kind === 'EVENT' ? '행사' : '활동 레시피'}</Badge>{item.common && <Badge tone="strong" icon="check">공통 놀거리</Badge>}</Row>
        <Button label={item.title} variant="ghost" onPress={() => router.push({ pathname: '/activity/[id]', params: { id: item.id } })} />
        {canInvite && <Button label="이 활동을 같이할 친구 찾기" variant="secondary" compact onPress={() => {
          useApp.getState().clear();
          router.push({ pathname: '/', params: { activity: item.id } });
        }} />}
      </View>)}
      {wishlist.hasNextPage && <Button label={full ? '더 보기' : '전체 위시리스트 보기'} variant="ghost"
        busy={wishlist.isFetchingNextPage} onPress={() => full ? void wishlist.fetchNextPage() : setFull(true)} />}
    </Card>}
  </>;
}
