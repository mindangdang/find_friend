import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Avatar } from '@/components/photos';
import { Badge, Button, Card, Choice, ErrorText, Field, Heading, NavRow, Row, Skeleton, T, useColors } from '@/components/ui';
import { useProgramSummary } from '@/features/experience-programs/api';
import { CompositionSummary, useCommunityActivity } from '@/features/people-discovery/DiscoveryPreview';
import { peopleHref } from '@/features/people-discovery/api';
import { conversationHref, useActivityConnectionWrite, useParticipantBoard, usePodStatus, type ActivityScope, type Candidate } from './api';

import { ProgramReport } from './ProgramReport';

const filters = [
  ['all', '전체'], ['peers', '비슷한 나이'], ['common', '공통 관심사'], ['new', '첫 참여'],
  ['met', '만났던 사람'], ['confirmed', '이번 회차 확정'], ['saved', '저장'],
] as const;
const pageSize = 8;

type AgeRange = { minAge?: number; maxAge?: number };
const ageOptions = [
  { label: '나이 제한 없음' }, { label: '19–24세', minAge: 19, maxAge: 24 },
  { label: '25–29세', minAge: 25, maxAge: 29 }, { label: '30–39세', minAge: 30, maxAge: 39 },
  { label: '40세 이상', minAge: 40 },
];

function ageLabel(range?: AgeRange) {
  if (range?.minAge && range.maxAge) return range.minAge + '–' + range.maxAge + '세';
  if (range?.minAge) return range.minAge + '세 이상';
  if (range?.maxAge) return range.maxAge + '세 이하';
  return '전체';
}

export function ParticipantBoard({ scope, id, active = true, available = true, inline = false }: {
  scope: ActivityScope; id: string; active?: boolean; available?: boolean; inline?: boolean;
}) {
  const [full, setFull] = useState(false);
  const [filter, setFilter] = useState('all');
  const [offset, setOffset] = useState(0);
  const [selected, select] = useState<string>();
  const [extra, setExtra] = useState(false);
  const [ageMenu, setAgeMenu] = useState(false);
  const [customAge, setCustomAge] = useState(false);
  const [min, setMin] = useState('');
  const [max, setMax] = useState('');
  const [ages, setAges] = useState<AgeRange>();
  const program = useProgramSummary(id, scope === 'program' && !full && (active || !inline));
  const community = useCommunityActivity(id, scope === 'community' && active && !full);
  const summary = scope === 'program' ? program : community;
  const invalidAges = [min, max].some((age) => age !== '' && (!/^\d+$/.test(age) || +age < 19 || +age > 120))
    || Boolean(min && max && +min > +max);
  const filtered = filter !== 'all' || ages !== undefined;
  const query = useParticipantBoard(scope, id, filter === 'saved' ? 'all' : filter, full ? offset : 0, active, ages);
  const board = query.error ? undefined : query.data;
  const matching = filter === 'saved' ? board?.saved.slice(full ? offset : 0, (full ? offset : 0) + pageSize) : board?.people;
  const source = full ? matching : filtered ? matching?.slice(0, 4) : board?.recommended;
  const people = Array.from(new Map(source?.map((candidate) => [candidate.id, candidate])).values());
  const more = filter === 'saved' ? (board?.saved.length ?? 0) > offset + pageSize : board?.more && offset + pageSize <= 300;
  const person = people.find((candidate) => candidate.id === selected);
  function chooseFilter(value: string) {
    setFilter(value);
    setOffset(0);
    select(undefined);
    if (value === 'saved') {
      setAges(undefined);
      setAgeMenu(false);
      setCustomAge(false);
      setMin('');
      setMax('');
    }
  }
  function applyAge(value?: AgeRange) {
    setAges(value?.minAge || value?.maxAge ? value : undefined);
    setOffset(0);
    select(undefined);
    setAgeMenu(false);
    setCustomAge(false);
    setMin(value?.minAge?.toString() ?? '');
    setMax(value?.maxAge?.toString() ?? '');
  }
  function switchMode() {
    setFull(!full);
    setOffset(0);
    select(undefined);
    setExtra(false);
    setAgeMenu(false);
    setCustomAge(false);
    setMin(ages?.minAge?.toString() ?? '');
    setMax(ages?.maxAge?.toString() ?? '');
  }

  return <View style={styles.board}>
    <T type="h3" accessibilityRole="header">{full ? '공개 참가자 둘러보기' : '참가자 정보판'}</T>
    {!active && <T type="small">로그인하면 공개에 동의한 참가자를 볼 수 있어요.</T>}
    {!full && summary.data && <CompositionSummary ageDistribution={summary.data.ageDistribution} genderDistribution={summary.data.genderDistribution} />}
    {!full && <ErrorText error={summary.error} retry={() => void summary.refetch()} />}
    {active && query.isPending && <Skeleton count={1} />}
    <ErrorText error={query.error} retry={() => void query.refetch()} />
    {board?.open === false && <T type="small">가입 전 참가자 공개가 열려 있지 않아요.</T>}
    {board?.open && <>
      <Row style={styles.wrap}>
        <T type="small">공개 동의 {board.publicCount}명</T>
        {full && <Button label="참가자 요약" compact variant="ghost" onPress={switchMode} />}
      </Row>
      {!full && people.length > 0 && <T type="small" style={styles.strong}>{filtered ? '조건에 맞는 참가자' : '추천 참가자'}</T>}
      {full && <>
        <Row style={styles.wrap}>{filters.slice(0, 3).map(([value, label]) =>
          <Choice compact key={value} label={label} active={filter === value} onPress={() => chooseFilter(value)} />)}</Row>
        <Row style={styles.wrap}>
          {filter !== 'saved' && <Choice compact label={'나이: ' + ageLabel(ages)} active={ageMenu} icon={ageMenu ? 'chevron-up' : 'chevron-down'}
            onPress={() => setAgeMenu(!ageMenu)} />}
          <Choice compact label={extra ? '추가 필터 접기' : '추가 필터'} active={extra} icon="sliders" onPress={() => setExtra(!extra)} />
        </Row>
        {extra && <Row style={styles.wrap}>{filters.slice(3).filter(([value]) => value !== 'confirmed' || scope === 'program')
          .map(([value, label]) => <Choice compact key={value} label={label} active={filter === value} onPress={() => chooseFilter(value)} />)}</Row>}
        {ageMenu && <View style={styles.board}>
          <Row style={styles.wrap}>{ageOptions.map(({ label, ...range }) =>
            <Choice compact key={label} label={label} active={ages?.minAge === range.minAge && ages?.maxAge === range.maxAge}
              onPress={() => applyAge(range)} />)}
            <Choice compact label="직접 설정" active={customAge} onPress={() => setCustomAge(!customAge)} />
          </Row>
          {customAge && <View style={styles.ageFields}>
            <Row style={styles.wrap}>
              <Field label="최소 공개 나이" value={min} onChangeText={setMin} maxLength={3} keyboardType="number-pad" style={styles.ageField} />
              <Field label="최대 공개 나이" value={max} onChangeText={setMax} maxLength={3} keyboardType="number-pad" style={styles.ageField} />
            </Row>
            <Button label="나이 범위 적용" compact variant="secondary" disabled={invalidAges} onPress={() =>
              applyAge({ minAge: min ? +min : undefined, maxAge: max ? +max : undefined })} />
            {invalidAges && <T type="small">19세부터 120세 사이의 범위를 입력해 주세요.</T>}
          </View>}
        </View>}
      </>}
      {(full || filtered) && <T type="small" accessibilityLiveRegion="polite">
        {filters.find(([value]) => value === filter)?.[1]} · 나이 {ageLabel(ages)} · {people.length}명 표시
      </T>}
      {people.length > 0 ? <CandidateGrid people={people} select={select} selected={selected} /> :
        <T type="small">{filter === 'saved' ? '이 활동에서 저장한 참가자가 없어요.' : full || filtered ?
          '이 조건에서 볼 수 있는 참가자가 없어요.' : '추천할 공개 참가자가 아직 없어요.'}</T>}
      {person && <CandidateActions key={person.id} person={person} id={id} scope={scope} available={available} />}
      {full && (offset > 0 || more) && <Row style={styles.wrap}>
        {offset > 0 && <Button label="이전 참가자" variant="secondary" compact onPress={() => { setOffset(offset - pageSize); select(undefined); }} />}
        {more && <Button label="다음 참가자" variant="secondary" compact onPress={() => { setOffset(offset + pageSize); select(undefined); }} />}
      </Row>}
      {!full && <Button label="전체 참가자" variant="secondary" compact icon="users" onPress={switchMode} />}
      {!inline && <NavRow href={conversationHref(scope, id)} title="참여 전 활동 대화" icon="message-circle" />}
    </>}
    {active && !inline && scope === 'program' && <NavRow href={peopleHref(scope, id)} title="이 프로그램에서 사람 찾기" icon="users" />}
  </View>;
}

function CandidateGrid({ people, select, selected }: { people: Candidate[]; select: (id?: string) => void; selected?: string }) {
  const colors = useColors();
  const [width, setWidth] = useState(0);
  const columns = width >= 500 ? 4 : width >= 280 ? 3 : 2;
  const size = columns >= 3 ? 64 : 58;
  return <View onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)} style={styles.grid}>
    {people.map((person) => <Pressable key={person.id} accessibilityRole="button" accessibilityLabel={person.nickname + ' 보기'}
      aria-expanded={selected === person.id} accessibilityHint={[
        person.age === null ? undefined : person.age + '세', ...person.interests.slice(0, 2),
      ].filter(Boolean).join(', ') || undefined} onPress={() => select(selected === person.id ? undefined : person.id)}
      style={({ pressed }) => [styles.tile, { flexBasis: width ? Math.floor((width - 8 * (columns - 1)) / columns) : '46%',
        backgroundColor: selected === person.id || pressed ? colors.surfaceSubtle : colors.surface,
        borderColor: selected === person.id ? colors.actionPrimary : colors.border }]}>
      <Avatar path={person.photo} name={person.nickname} size={size} />
      <T type="small" style={styles.strong} numberOfLines={1}>{person.nickname}</T>
      {person.age !== null && <T type="caption" color={colors.textSecondary}>{person.age}세</T>}
      <T type="caption" color={colors.textSecondary} numberOfLines={2}>{person.interests.slice(0, 2).join(' · ') || '관심사 비공개'}</T>
    </Pressable>)}
  </View>;
}

function CandidateActions({ person, id, scope, available }: { person: Candidate; id: string; scope: ActivityScope; available: boolean }) {
  const [draft, setDraft] = useState('');
  const [showMessage, setShowMessage] = useState(false);
  const [status, setStatus] = useState('');
  const write = useActivityConnectionWrite();
  const body = { peer: person.id, scope, context: id };
  const pod = usePodStatus(id, scope === 'program');
  const podPerson = pod.data?.enabled && !pod.data.room ? pod.data.people.find((item) => item.id === person.id) : undefined;
  return <Card>
    <Heading title={person.nickname} subtitle={person.bio || undefined} />
    <Row style={styles.wrap}>
      {person.met && <Badge>함께한 기록 있음</Badge>}
      {person.newcomer && <Badge>확인된 이전 참석 없음</Badge>}
    </Row>
    <Button label={person.saved ? '저장 취소' : '이 활동에 참가자 저장'} variant="secondary" busy={write.isPending}
      onPress={() => write.mutate({ action: 'save', body: { ...body, enabled: !person.saved } })} />
    {person.contact && (showMessage ? <>
      {scope === 'program' && <T type="small">호감 메시지는 참가 신청과 별개예요.</T>}
      <Field label="활동과 관련된 호감 메시지" value={draft} onChangeText={setDraft} maxLength={160} multiline
        placeholder="저도 이번 활동에 관심 있어요." />
      <Button label="호감 메시지 보내기" icon="send" disabled={!draft.trim()} busy={write.isPending}
        onPress={() => write.mutate({ action: 'introduce', body: { ...body, text: draft } }, {
          onSuccess: () => { setStatus('호감 메시지를 보냈어요. 대화에서 응답을 확인할 수 있어요.'); setShowMessage(false); },
        })} />
    </> : <Button label="호감 메시지 쓰기" variant="secondary" icon="message-circle" onPress={() => setShowMessage(true)} />)}
    {available && scope === 'program' && <NavRow title="활동 같이할래요?" icon="users"
      href={{ pathname: '/joint-experience', params: { cohort: id, peer: person.id, scope, scopeId: id } }} />}
    {podPerson && <>
      <Button label={podPerson.selected ? '같은 조 희망 취소' : '이 사람과 같은 조 희망'} variant="ghost" compact busy={write.isPending}
        onPress={() => write.mutate({ action: 'prefer', body: { scope: 'pod', cohort: id, peer: person.id, enabled: !podPerson.selected } })} />
      <T type="caption">같은 조를 서로 희망하면 편성에 반영돼요. 내 선택은 비공개예요.</T>
    </>}
    <NavRow title={person.nickname + '님과 알아가기'} icon="user" href={peopleHref(scope, id, person.id)} />
    {scope === 'program' && <ProgramReport cohort={id} peer={person.id} />}
    {status ? <T accessibilityLiveRegion="polite">{status}</T> : null}
    <ErrorText error={write.error} />
  </Card>;
}

const styles = StyleSheet.create({
  board: { gap: 10 },
  strong: { fontWeight: '700' },
  wrap: { flexWrap: 'wrap', gap: 7 },
  ageFields: { gap: 8, alignItems: 'flex-start' },
  ageField: { width: 100, minHeight: 44, paddingVertical: 8 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  tile: { borderRadius: 12, borderWidth: 1, minWidth: 0, maxWidth: 146, padding: 6, gap: 3, alignItems: 'flex-start' },
});
