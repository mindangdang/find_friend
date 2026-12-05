import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { Badge, Row, T, useColors } from '@/components/ui';
import { dateLabel } from '@/lib/format';
import { reasonLabels, frequencyLabels, type PublicIntent } from './contract';

export function IntentSummary({ items }: { items: PublicIntent[] }) {
  const colors = useColors();
  const [time, setTime] = useState(Date.now);
  useEffect(() => {
    const next = Math.min(...items.map(({ endsAt }) => Date.parse(endsAt)).filter((end) => end > time));
    if (!Number.isFinite(next)) return;
    const timer = setTimeout(() => setTime(Date.now()), Math.min(2147483647, Math.max(0, next - Date.now())));
    return () => clearTimeout(timer);
  }, [items, time]);
  const active = items.filter(({ endsAt }) => Date.parse(endsAt) > time);
  if (!active.length) return null;
  return <View style={{ gap: 10 }}>
    <T type="h3">함께하고 싶은 활동</T>
    {active.map((item) => <View key={item.id} style={{ gap: 4 }}>
      <T style={{ fontWeight: '700' }}>{item.title}</T>
      <Row style={{ flexWrap: 'wrap' }}>
        {item.activities.map((activity) => <Badge key={activity.id ?? activity.label}>{activity.label}</Badge>)}
      </Row>
      {item.reason && <T type="small">{reasonLabels[item.reason]}</T>}
      <T type="small" color={colors.textSecondary}>{frequencyLabels[item.frequency]} · {dateLabel(item.endsAt)}까지 공개</T>
      {Boolean(item.description) && <T>{item.description}</T>}
    </View>)}
  </View>;
}
