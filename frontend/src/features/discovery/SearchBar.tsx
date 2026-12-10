import { router } from 'expo-router';
import { StyleSheet, TextInput, View } from 'react-native';
import { Icon, IconButton, Row, useColors } from '@/components/ui';

export function SearchBar({ draft, setDraft, submit, clear, active, autoFocus }: {
  draft: string; setDraft: (value: string) => void; submit: (value: string) => void;
  clear: () => void; active: boolean; autoFocus: boolean;
}) {
  const colors = useColors();
  return <Row style={styles.searchBar}>
      <IconButton name="arrow-left" label="뒤로 가기" onPress={() => router.canGoBack() ? router.back() : router.replace(active ? '/' : '/experiences')} />
      <View style={[styles.inputFrame, { backgroundColor: colors.surface, borderColor: colors.borderStrong }]}>
        <Icon name="search" size={17} color={colors.textSecondary} />
        <TextInput accessibilityLabel="무엇을 찾고 있나요?" placeholder="활동, 모임, 사람 검색"
          value={draft} maxLength={120} autoFocus={autoFocus} autoCorrect={false} returnKeyType="search"
          placeholderTextColor={colors.textMuted} style={[styles.input, { color: colors.textPrimary }]}
          onChangeText={setDraft} onSubmitEditing={() => submit(draft)} />
        {draft.length > 0 && <IconButton name="x" label="검색어 지우기" onPress={clear} />}
      </View>
      {Boolean(draft.trim()) && <IconButton name="arrow-right" label="검색" onPress={() => submit(draft)} />}
    </Row>;
}

const styles = StyleSheet.create({
  searchBar: { alignItems: 'center', gap: 5 },
  inputFrame: { flex: 1, minWidth: 0, minHeight: 48, borderWidth: 1, borderRadius: 14, paddingLeft: 11,
    flexDirection: 'row', alignItems: 'center', gap: 8 },
  input: { flex: 1, minWidth: 0, minHeight: 46, paddingVertical: 8, paddingRight: 6, fontSize: 16 },
});
