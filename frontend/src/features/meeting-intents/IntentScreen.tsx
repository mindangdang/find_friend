import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Badge, Button, Card, Choice, Empty, ErrorText, Field, Heading, NavRow, Row, Screen, Skeleton, T, useColors } from '@/components/ui';
import { useActivity } from '@/features/activities/api';
import { useOwnStory } from '@/features/social-stories/api';
import { useApp, useData } from '@/lib/api';
import { idSchema } from '@/infrastructure/supabase/contracts';
import { dateLabel } from '@/lib/format';
import type { Self } from '@/lib/types';
import { intentLabels, useUniversalIntents, useUniversalIntentWrite } from './api';
import { ActivityPicker, InterpretDraft } from './ActivityPicker';
import { IntentConditions } from './IntentConditions';
import { emptySearch, frequencyLabels, scopeLabels, searchSchema, statusLabels,
  type IntentSearch, type OwnIntent } from './contract';
import { QuickIntentScreen } from './QuickIntentScreen';

type Draft = { existing?: OwnIntent; title?: string; eventId?: string; activityLabel?: string; storyText?: string; search?: IntentSearch };
type SaveAction = 'save' | 'pause' | 'reactivate' | 'delete';

function makeSearch(existing?: OwnIntent): IntentSearch {
  if (!existing) return { ...emptySearch(), purpose: 'friend' };
  return { activities: existing.activities.map(({ id, label, custom }) => !custom && id ? { id } : { label }),
    combination: existing.combination, purpose: existing.purpose, method: 'offline',
    timezone: existing.timezone, availability: existing.availability, scheduleCondition: existing.scheduleCondition,
    frequency: existing.frequency, frequencyCondition: existing.frequencyCondition,
    allowSimilar: existing.allowSimilar, openToCategory: existing.openToCategory,
    region: existing.region ?? undefined, durationMinutes: existing.durationMinutes ?? undefined, budgetMax: existing.budgetMax ?? undefined };
}

function Editor({ me, source, onSubmit, busy, error }: {
  me: Self; source: Draft; onSubmit: ReturnType<typeof useUniversalIntentWrite>['mutate']; busy: boolean; error: Error | null;
}) {
  const colors = useColors();
  const existing = source.existing;
  const [search, setSearch] = useState(() => {
    const value = source.search ?? makeSearch(existing);
    return source.activityLabel ? { ...value, activities: [{ label: source.activityLabel }] } : value;
  });
  const [title, setTitle] = useState(existing?.title ?? source.title ?? '');
  const [desc, setDesc] = useState(existing?.description ?? '');
  const [eventId, setEventId] = useState(existing?.eventId ?? source.eventId);
  const [scope, setScope] = useState<OwnIntent['scope']>(existing?.scope ?? (source.search ? 'private' : me.socialMode === 'I' && me.acceptingInvites ? 'new' : 'met'));
  const [level, setLevel] = useState<OwnIntent['intensity']>(existing?.intensity ?? 2);
  const duration = existing ? Date.parse(existing.endsAt) - Date.parse(existing.startsAt) : 0;
  const [publication, setPublication] = useState<'now' | 'fortnight' | 'month'>(
    duration > 14 * 86400000 ? 'month' : duration > 0 && duration <= 7200000 ? 'now' : 'fortnight');
  const [min, setMin] = useState(existing?.minPeople ?? source.search?.headcount ?? 3);
  const [max, setMax] = useState(existing?.maxPeople ?? source.search?.headcount ?? 6);
  const [advanced, setAdvanced] = useState(false);
  const validSearch = searchSchema.safeParse(search);
  const valid = title.trim().length > 0 && validSearch.success && min >= 3 && max >= min && max <= 6;
  const scopes = Object.entries(scopeLabels).filter(([key]) => key !== 'new' && key !== 'all' || me.socialMode === 'I' && me.acceptingInvites);
  const canPublish = scopes.some(([key]) => key === scope);
  const submit = (status: 'active' | 'draft') => {
    if (!validSearch.success) return;
    onSubmit({ action: 'save', body: { id: existing?.id, revision: existing?.revision,
      input: { ...validSearch.data, title, description: desc, scope, status, intensity: level, minPeople: min, maxPeople: max,
        publication, eventId: eventId ?? null } } });
  };
  return <>
    <ActivityPicker uid={me.id} value={search} onChange={setSearch} onPreset={(preset) => {
      setTitle(preset.title); setEventId(preset.eventId ?? source.eventId);
    }} />
    <InterpretDraft value={search} onChange={setSearch} initialText={source.storyText} />
    <Field label="만남 제목" placeholder="예: 퇴근 후 성수 카공" value={title} onChangeText={setTitle} maxLength={60} />
    <Field label="설명 (선택)" value={desc} onChangeText={setDesc} maxLength={240} multiline />
    {eventId && <Badge icon="calendar">놀거리 연결됨</Badge>}
    <IntentConditions value={search} onChange={setSearch} />
    <Card>
      <T type="h3">만남 의사 강도</T>
      <Row style={{ flexWrap: 'wrap' }}>{([1, 2, 3] as const).map((option) =>
        <Choice key={option} label={intentLabels[option]} active={level === option} onPress={() => setLevel(option)} />)}</Row>
      <T type="h3">공개 범위</T>
      <Row style={{ flexWrap: 'wrap' }}>{scopes.map(([key, label]) =>
        <Choice key={key} label={label} active={scope === key} onPress={() => setScope(key as OwnIntent['scope'])} />)}</Row>
      <T type="small" color={colors.textSecondary}>새 친구에게 공개하려면 I 모드와 초대 받기를 켜 주세요.</T>
      <Button label={advanced ? '인원·공개 기간 접기' : '인원·공개 기간 설정'} compact variant="ghost" onPress={() => setAdvanced(!advanced)} />
      {advanced && <>
        <T type="h3">공개 기간</T>
        <Row style={{ flexWrap: 'wrap' }}>
          {([['now', '2시간'], ['fortnight', '14일'], ['month', '30일']] as const).map(([key, label]) =>
            <Choice key={key} label={label} active={publication === key} onPress={() => setPublication(key)} />)}
        </Row>
        <T type="small" color={colors.textSecondary}>기간이 지나면 숨겨져요. 여전히 함께할 사람을 찾고 있다면 다시 공개해 주세요.</T>
        <Field label="최소 인원 (3~6명)" keyboardType="number-pad" value={min ? String(min) : ''} maxLength={1} onChangeText={(text) => setMin(Number(text) || 0)} />
        <Field label="최대 인원 (3~6명)" keyboardType="number-pad" value={max ? String(max) : ''} maxLength={1} onChangeText={(text) => setMax(Number(text) || 0)} />
      </>}
    </Card>
    <Button label={scope === 'private' ? '나만 보이게 저장' : '만남 의사 공개'} disabled={!valid || !canPublish} busy={busy}
      onPress={() => submit(scope === 'private' ? 'draft' : 'active')} />
    {scope !== 'private' && <Button label="임시 저장" variant="secondary" disabled={!valid || busy} onPress={() => submit('draft')} />}
    <ErrorText error={error} />
  </>;
}

function IntentItem({ item, onEdit, change, busy }: {
  item: OwnIntent; onEdit: () => void; change: (action: SaveAction) => void; busy: boolean;
}) {
  const colors = useColors();
  const [deleting, setDeleting] = useState(false);
  return <Card>
    <Row style={{ flexWrap: 'wrap', justifyContent: 'space-between' }}>
      <T type="h3" style={{ flexShrink: 1 }}>{item.title}</T><Badge>{statusLabels[item.status]}</Badge>
    </Row>
    <T>{item.activities.map((activity) => activity.label).join(item.combination === 'all' ? ' + ' : ' 또는 ')}</T>
    <T type="small" color={colors.textSecondary}>{scopeLabels[item.scope]} · {frequencyLabels[item.frequency]} · {intentLabels[item.intensity]}</T>
    {item.status === 'active' && <T type="small" color={colors.textSecondary}>{dateLabel(item.endsAt)}까지 공개</T>}
    <Row style={{ flexWrap: 'wrap' }}>
      <Button label="수정" compact variant="secondary" disabled={busy} onPress={onEdit} />
      {item.status === 'active' && <Button label="일시 중지" compact variant="ghost" disabled={busy} onPress={() => change('pause')} />}
      {['paused', 'expired'].includes(item.status) && <Button label="다시 공개" compact variant="secondary" disabled={busy} onPress={() => change('reactivate')} />}
      <Button label={deleting ? '삭제 취소' : '삭제'} compact variant="ghost" disabled={busy} onPress={() => setDeleting(!deleting)} />
    </Row>
    {deleting && <>
      <T>이 만남 의사를 목록에서 삭제할까요?</T>
      <Button label="만남 의사 삭제" variant="secondary" busy={busy} onPress={() => change('delete')} />
    </>}
  </Card>;
}

function IntentManager({ me, source }: { me: Self; source?: Draft }) {
  const result = useUniversalIntents(me.id);
  const write = useUniversalIntentWrite(me.id);
  const [draft, setDraft] = useState<Draft | null>(source ?? null);
  useEffect(() => {
    if (source?.search) useApp.setState({ intentDraft: undefined });
  }, [source?.search]);
  const reply = (action: SaveAction, body: Parameters<typeof write.mutate>[0]['body']) =>
    write.mutate({ action, body }, { onSuccess: () => setDraft(null) });
  return <Screen back pageWidth={620}>
    <Heading title="만남 의사 표현" subtitle="함께하고 싶은 활동을 따로 공개하고 관리해요." />
    {draft ? <>
      <Button label="목록으로 돌아가기" variant="ghost" onPress={() => { setDraft(null); write.reset(); }} />
      <Editor key={draft.existing?.id ?? 'draft'} me={me} source={draft} busy={write.isPending} error={write.error}
        onSubmit={({ action, body }) => reply(action, body)} />
    </> : <>
      <Button label="만남 의사 추가" icon="plus" onPress={() => { write.reset(); setDraft({}); }} />
      {write.isSuccess && <T accessibilityLiveRegion="polite">만남 의사 목록을 업데이트했어요.</T>}
      {result.isPending && <Skeleton />}
      <ErrorText error={result.error ?? write.error} retry={result.error ? () => void result.refetch() : undefined} />
      {result.data?.intents.length === 0 && <Empty title="아직 등록한 만남 의사가 없어요" icon="clock" />}
      {result.data?.intents.map((item) => <IntentItem key={item.id} item={item} onEdit={() => { write.reset(); setDraft({ existing: item }); }}
        change={(action) => reply(action, { id: item.id, revision: item.revision })} busy={write.isPending} />)}
      {me.socialMode === 'E' && <NavRow href="/meeting-intent?legacy=yes" title="만났던 친구에게 빠른 만남 의사 알리기" icon="clock" />}
    </>}
  </Screen>;
}

export function IntentScreen() {
  const { legacy, activity, fromStory, fromSearch, title, presetEvent } = useLocalSearchParams<{ legacy?: string; activity?: string; fromStory?: string; fromSearch?: string; title?: string; presetEvent?: string }>();
  const me = useData('self');
  const detail = useActivity(activity);
  const router = useRouter();
  const search = useApp((state) => state.intentDraft);
  const { result: story } = useOwnStory(fromStory === 'yes');
  if (me.error || detail.error) return <Screen back><ErrorText error={me.error ?? detail.error} retry={() => void (me.error ? me.refetch() : detail.refetch())} /></Screen>;
  if (!me.data || activity && detail.isPending) return <Screen back><Skeleton /></Screen>;
  if (legacy === 'yes' && me.data.socialMode === 'I') return <Redirect href="/story?kind=intent" />;
  if (legacy === 'yes' || legacy === 'manage') return <QuickIntentScreen />;
  if (activity && !detail.data) return <Screen back><Empty title="연결할 놀거리를 찾지 못했어요" />
    <Button label="만남 의사 열기" onPress={() => router.setParams({ activity: '' })} /></Screen>;
  if (fromStory === 'yes' && story.isPending) return <Screen back><Skeleton /></Screen>;
  const storyText = story.data?.story?.text;
  const source = detail.data ? { title: detail.data.title.slice(0, 60), eventId: detail.data.id, activityLabel: detail.data.title.slice(0, 45) }
    : fromStory === 'yes' ? { title: storyText?.slice(0, 60), storyText }
    : fromSearch === 'yes' && search ? { search, title: typeof title === 'string' ? title.slice(0, 60) : undefined,
      eventId: typeof presetEvent === 'string' && idSchema.safeParse(presetEvent).success ? presetEvent : undefined } : undefined;
  return <IntentManager key={activity || (fromStory ? 'story' : fromSearch ? 'search' : 'intent-list')} me={me.data} source={source} />;
}
