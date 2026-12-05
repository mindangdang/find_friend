import { router } from 'expo-router';
import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useState } from 'react';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button, Choice, Field, IconButton, Row, T, useColors } from '@/components/ui';
import { activityLabels } from '@/features/meeting-intents/api';
import { interests } from '@/lib/config';
import { timeFilters } from './model';

export type DiscoveryFilters = { tag: string | null; minutes: number; sameGender: boolean; intentActivity: string | null };
export const emptyFilters: DiscoveryFilters = { tag: null, minutes: 0, sameGender: false, intentActivity: null };

export function FilterSheet({ filters, isNew, scoped, limit, onApply, onClose }: {
  filters: DiscoveryFilters; isNew: boolean; scoped: boolean; limit?: number; onApply: (filters: DiscoveryFilters) => void; onClose: () => void;
}) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const [draft, setDraft] = useState(filters);
  const [custom, setCustom] = useState(filters.minutes ? String(filters.minutes) : '');
  const minutes = Number(custom);
  const valid = !custom || /^\d{1,3}$/.test(custom) && minutes >= 1 && minutes <= 180;
  return <Modal transparent visible onRequestClose={onClose} animationType="none">
    <View style={styles.overlay}>
      <Pressable accessibilityRole="button" accessibilityLabel="추천 조건 닫기" onPress={onClose}
        style={[StyleSheet.absoluteFill, { backgroundColor: colors.shadow, opacity: 0.45 }]} />
      <View accessibilityViewIsModal style={[styles.sheet, { backgroundColor: colors.surface, borderColor: colors.border, paddingBottom: Math.max(16, insets.bottom) }]}>
        <Row style={{ justifyContent: 'space-between' }}><T type="h2" accessibilityRole="header">추천 조건</T><IconButton name="x" label="닫기" onPress={onClose} /></Row>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 12, paddingBottom: 10 }}>
          {isNew && <>
            <Button label="상호 추천 기본 설정" variant="secondary" icon="sliders" onPress={() => { onClose(); router.push('/settings?section=recommendation'); }} />
            <T type="h3">대중교통 이동 시간</T>
            <T type="small" color={colors.textSecondary}>{limit ? `내 최대 이동 시간은 ${limit}분이에요.` : '친구의 이동 시간 조건도 적용돼요.'}</T>
            <Row style={{ flexWrap: 'wrap' }}>{timeFilters.map(({ value, label }) => <Choice key={value}
              label={value ? label : '기본 조건'} active={minutes === value} onPress={() => setCustom(value ? String(value) : '')} />)}</Row>
            <Field label="이 탐색에만 적용할 시간 (분)" keyboardType="number-pad" maxLength={3} value={custom} onChangeText={setCustom} />
          </>}
          <T type="h3">성별</T>
          <Row style={{ flexWrap: 'wrap' }}>
            <Choice label="모든 성별" active={!draft.sameGender} onPress={() => setDraft({ ...draft, sameGender: false })} />
            <Choice label="동성 친구" active={draft.sameGender} onPress={() => setDraft({ ...draft, sameGender: true })} />
          </Row>
          <T type="h3">만나고 싶은 활동</T>
          <Row style={{ flexWrap: 'wrap' }}>
            <Choice label="모든 활동" active={draft.intentActivity === null} onPress={() => setDraft({ ...draft, intentActivity: null })} />
            {Object.entries(activityLabels).map(([key, label]) => <Choice key={key} label={label} active={draft.intentActivity === key}
              onPress={() => setDraft({ ...draft, intentActivity: key })} />)}
          </Row>
          {!scoped && <>
            <T type="h3">관심사</T>
            <Row style={{ flexWrap: 'wrap' }}>
              <Choice label="모든 관심사" active={draft.tag === null} onPress={() => setDraft({ ...draft, tag: null })} />
              {interests.map(({ id, label }) => <Choice key={id} label={label} active={draft.tag === id}
                onPress={() => setDraft({ ...draft, tag: id })} />)}
            </Row>
          </>}
        </ScrollView>
        <Row style={{ flexWrap: 'wrap', justifyContent: 'space-between' }}>
          <Button label="초기화" variant="ghost" onPress={() => { setDraft(emptyFilters); setCustom(''); }} />
          <Button label="취소" variant="ghost" onPress={onClose} />
          <Button label="조건 적용" disabled={isNew && !valid} onPress={() => onApply({ ...draft, minutes: isNew ? minutes : 0 })} />
        </Row>
      </View>
    </View>
  </Modal>;
}

const styles = StyleSheet.create({
  overlay: { flex: 1, alignItems: 'center', justifyContent: 'flex-end' },
  sheet: { width: '100%', maxWidth: 590, maxHeight: '90%', borderWidth: 1, borderTopLeftRadius: 24, borderTopRightRadius: 24, gap: 6, padding: 16 },
});
