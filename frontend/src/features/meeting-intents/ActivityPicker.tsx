import { useState } from 'react';
import { View } from 'react-native';
import { Button, Card, Choice, ErrorText, Field, Row, Skeleton, T, useColors } from '@/components/ui';
import { supabase } from '@/infrastructure/supabase/client';
import { getLocalAiOrigin } from '@/features/ai/config';
import { recordSituation } from '@/features/situations/api';
import { useIntentCatalog } from './api';
import { activitySearchKey, appliedDraft, interpretedIntent, matchingActivities, termKey,
  type IntentCatalog, type IntentSearch, type IntentTerm } from './contract';

export function ActivityPicker({ uid, value, onChange, onPreset, searchFirst }: {
  searchFirst?: boolean; uid: string; value: IntentSearch; onChange: (next: IntentSearch) => void; onPreset?: (preset: IntentCatalog['presets'][number]) => void;
}) {
  const colors = useColors();
  const catalog = useIntentCatalog(uid);
  const [input, setInput] = useState('');
  const [category, setCategory] = useState<string>();
  const [expanded, setExpanded] = useState(false);
  const [resultLimit, setResultLimit] = useState(8);
  const data = catalog.data;
  const needle = activitySearchKey(input);
  const matches = data ? matchingActivities(data, input, needle ? undefined : category) : [];
  const exact = matches.find((item) => [item.label, ...item.aliases].some((name) => activitySearchKey(name) === needle));
  const titleFor = (item: IntentTerm) => 'label' in item ? item.label : data?.activities.find((a) => a.id === item.id)?.label ?? item.id;
  const full = value.activities.length >= 5;
  const toggle = (item: IntentTerm) => {
    const key = termKey(item);
    const chosen = value.activities.some((a) => termKey(a) === key);
    onChange({ ...value, activities: chosen ? value.activities.filter((a) => termKey(a) !== key) : [...value.activities, item].slice(0, 5) });
    if (!chosen) {
      recordSituation(uid, needle ? 'search' : 'picker', 'id' in item ? { id: item.id, kind: 'activity' } : undefined);
      if (needle) setInput('');
    }
  };
  const preferred = [...new Set([...(data?.recentActivityIds ?? []), ...(data?.personalizedActivityIds ?? []),
    ...(data?.wishlistActivityIds ?? []), ...(data?.nearbyActivityIds ?? [])])];
  const suggested = [...new Set([...preferred, ...(data?.timelyActivityIds ?? [])])].flatMap((id) => data?.activities.filter((a) => a.id === id) ?? []).slice(0, 6);
  const presetOrder = [...(data?.presets ?? [])].sort((a, b) => {
    const relevance = (p: typeof a) => p.activityIds.some((id) => preferred.includes(id)) ? 2 :
      p.activityIds.some((id) => data?.timelyActivityIds?.includes(id)) ? 1 : 0;
    return relevance(b) - relevance(a);
  });
  const selectPreset = (preset: IntentCatalog['presets'][number]) => {
    recordSituation(uid, 'picker', { id: preset.id, kind: 'preset' });
    onChange({ ...value, activities: preset.activityIds.map((id) => ({ id })), combination: preset.combination ?? 'all',
      frequency: preset.frequency ?? 'undecided',
      frequencyCondition: preset.frequency && preset.frequency !== 'undecided' ? 'preferred' : 'unknown' });
    onPreset?.(preset);
  };
  const field = <Field label="함께할 활동 검색" placeholder="예: 카공, 저녁 식사, 러닝" value={input} maxLength={45}
      autoCapitalize="none" onChangeText={(next) => { setInput(next); setResultLimit(8); }} />;
  return <Card>
    {searchFirst && field}
    {data && !input.trim() && presetOrder.length > 0 && (!searchFirst || expanded) && <>
      <T type="h3">{preferred.length ? '추천 활동 시작점' : '일반 추천'}</T>
      <Row style={{ flexWrap: 'wrap' }}>{presetOrder.slice(0, expanded ? 30 : searchFirst ? 0 : 4).map((preset) =>
        <Choice key={preset.id} label={preset.title} active={preset.activityIds.map((id) => id).join(',') === value.activities.map(termKey).join(',')}
          onPress={() => selectPreset(preset)} />)}</Row>
    </>}
    {!searchFirst && field}
    {catalog.isPending && <Skeleton />}
    {catalog.error && <ErrorText error={catalog.error} retry={() => void catalog.refetch()} />}
    {value.activities.length > 0 && <View style={{ gap: 5 }}>
      <T type="small" color={colors.textSecondary} accessibilityLiveRegion="polite">{value.activities.length}/5개 선택</T>
      <Row style={{ flexWrap: 'wrap' }}>{value.activities.map((item) =>
        <Choice key={termKey(item)} label={`${titleFor(item)} 빼기`} active onPress={() => toggle(item)} />)}</Row>
    </View>}
    {!input.trim() && suggested.length > 0 && <Row style={{ flexWrap: 'wrap' }}>
      {suggested.map((a) => <Choice key={a.id} label={a.label} active={value.activities.some((v) => termKey(v) === a.id)}
        onPress={() => toggle({ id: a.id })} />)}
    </Row>}
    {!input.trim() && data && <Button label={expanded ? '활동 분류 접기' : '활동 분류 둘러보기'} variant="ghost" compact
      onPress={() => { setExpanded(!expanded); setResultLimit(8); setCategory(undefined); }} />}
    {expanded && !input.trim() && data && <Row style={{ flexWrap: 'wrap' }}>
      {data.categories.map((item) => <Choice key={item.id} label={item.label} active={category === item.id}
        onPress={() => { setCategory(category === item.id ? undefined : item.id); setResultLimit(8); }} />)}
    </Row>}
    {(Boolean(needle) || expanded) && <Row style={{ flexWrap: 'wrap' }}>
      {matches.slice(0, resultLimit).map((item) => {
        const active = value.activities.some((a) => termKey(a) === item.id);
        return <Choice key={item.id} label={item.label} active={active}
          onPress={() => { if (!full || active) toggle({ id: item.id }); }} />;
      })}
    </Row>}
    {(Boolean(needle) || expanded) && matches.length > resultLimit && <Button label="활동 더 보기" variant="ghost" compact
      onPress={() => setResultLimit(resultLimit + 12)} />}
    {Boolean(needle) && data && matches.length === 0 && <T color={colors.textSecondary}>검색과 일치하는 활동이 없어요.</T>}
    {!full && needle.length >= 2 && data && !exact && !value.activities.some((a) => termKey(a) === termKey({ label: input })) &&
      <Button label={`“${input.trim()}” 직접 추가`} variant="secondary" compact onPress={() => toggle({ label: input.trim() })} />}
    {full && <T type="small" color={colors.textSecondary}>다른 활동을 넣으려면 선택한 활동 하나를 빼 주세요.</T>}
    {value.activities.length > 1 && <Row style={{ flexWrap: 'wrap' }}>
      <Choice label="모든 활동 함께" active={value.combination === 'all'} onPress={() => onChange({ ...value, combination: 'all' })} />
      <Choice label="하나라도 가능" active={value.combination === 'any'} onPress={() => onChange({ ...value, combination: 'any' })} />
    </Row>}
  </Card>;
}

export function InterpretDraft({ value, onChange, initialText }: { value: IntentSearch; onChange: (next: IntentSearch) => void; initialText?: string }) {
  const origin = getLocalAiOrigin();
  const [open, setOpen] = useState(Boolean(initialText));
  const [text, setText] = useState(initialText ?? '');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  if (!origin) return null;
  const interpret = async () => {
    setBusy(true);
    setMessage('');
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30000);
    try {
      const { data } = await supabase.auth.getSession();
      if (!data.session) throw new Error('다시 로그인해 주세요.');
      const response = await fetch(`${origin}/api/v1/ai/intents/interpret`, {
        method: 'POST', cache: 'no-store', credentials: 'omit', redirect: 'error', signal: controller.signal,
        headers: { Authorization: `Bearer ${data.session.access_token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: text.trim(), timezone: value.timezone }),
      });
      if (!response.ok) throw new Error('AI로 조건을 가져오지 못했어요. 활동과 시간을 직접 고를 수 있어요.');
      const result = interpretedIntent.parse(await response.json());
      onChange(appliedDraft(value, result.draft));
      setMessage(result.draft.clarification ?? '아래에 채워진 조건을 확인하고 필요하면 고쳐 주세요.');
    } catch {
      setMessage('AI로 조건을 가져오지 못했어요. 활동과 시간을 직접 고를 수 있어요.');
    } finally {
      clearTimeout(timeout);
      setBusy(false);
    }
  };
  return <Card>
    <Button label={open ? '문장 입력 닫기' : '문장으로 입력하기'} variant="ghost" compact onPress={() => setOpen(!open)} />
    {open && <>
      <Field label="언제 무엇을 하고 싶어요?" value={text} onChangeText={setText} maxLength={500} multiline
        placeholder="예: 이번 주말 성수에서 카공하고 저녁 먹을 친구" />
      <Button label="조건 미리 채우기" variant="secondary" busy={busy} disabled={text.trim().length < 3} onPress={() => void interpret()} />
      {Boolean(message) && <T accessibilityLiveRegion="polite">{message}</T>}
    </>}
  </Card>;
}
