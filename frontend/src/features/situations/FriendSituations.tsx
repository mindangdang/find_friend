import { useEffect, useRef } from 'react';
import { View } from 'react-native';
import { Button, Heading, NavRow, Row } from '@/components/ui';
import type { Self } from '@/lib/types';
import { router } from 'expo-router';
import { recordSituation, useSituations } from './api';

export function FriendSituations({ me }: { me: Self }) {
  const home = useSituations(me.id, me.socialMode);
  const seen = useRef(new Set<string>());
  const representative = home.data?.representative ?? [];
  const suggestions = home.data?.suggested ?? [];
  const cards = [...representative.slice(0, 1), ...suggestions, ...representative.slice(1)].slice(0, 3);
  useEffect(() => {
    for (const card of cards) {
      if (seen.current.has(card.id)) continue;
      seen.current.add(card.id);
      recordSituation(me.id, 'impression', { id: card.id, kind: card.kind });
    }
  }, [cards, me.id]);
  return <View style={{ gap: 12 }}>
    <Heading title="오늘, 누구와 무엇을 할까요?" />
    <Button label="함께할 활동 검색" icon="search" onPress={() => router.push('/activity-search')} />
    {cards.length > 0 && <Row style={{ flexWrap: 'wrap' }}>
      {cards.map((card) => <Button key={card.id} label={card.title} icon={card.icon} variant="secondary" compact
        onPress={() => {
          recordSituation(me.id, representative.includes(card) ? 'representative' : 'recommended', { id: card.id, kind: card.kind });
          router.push({ pathname: '/activity-search', params: { selection: card.kind + ':' + card.id } });
        }} />)}
    </Row>}
    <NavRow href="/group-discovery" title="모집 중인 그룹 보기" icon="users" />
  </View>;
}
