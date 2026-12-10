import type { ReactNode } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { useColors } from '@/design/theme';
import { Button } from './controls';
import { Card, Icon, Row, T, type IconName } from './primitives';

export function ErrorText({ error, retry }: { error: unknown; retry?: () => void }) {
  const colors = useColors();
  if (!error) return null;
  return <Card style={{ backgroundColor: colors.dangerSurface, borderColor: colors.dangerForeground }}>
    <Row style={{ alignItems: 'flex-start' }}>
      <Icon name="alert-circle" size={17} color={colors.dangerForeground} />
      <T color={colors.dangerForeground} accessibilityRole="alert" accessibilityLiveRegion="polite" style={{ flex: 1 }}>{error instanceof Error ? error.message : String(error)}</T>
    </Row>
    {retry && <Button variant="secondary" label="다시 시도" icon="refresh-cw" compact onPress={retry} />}
  </Card>;
}

export function Busy() {
  const colors = useColors();
  return <View style={{ padding: 28 }}><ActivityIndicator color={colors.textPrimary} accessibilityLabel="불러오는 중" /></View>;
}

export function Skeleton({ count = 3 }: { count?: number }) {
  const colors = useColors();
  return <View accessibilityLabel="불러오는 중" accessibilityRole="progressbar" style={{ gap: 12 }}>
    {Array.from({ length: count }, (_, index) => <View key={index} style={{ backgroundColor: colors.surfaceSubtle, height: 74, borderRadius: 14 }} />)}
  </View>;
}

export function Empty({ title, icon = 'inbox', children }: { title: string; icon?: IconName; children?: ReactNode }) {
  return <Card style={styles.empty}>
    <Icon name={icon} size={24} /><T type="h3">{title}</T>{children}
  </Card>;
}

const styles = StyleSheet.create({
  empty: { alignItems: 'flex-start', paddingVertical: 24 },
});
