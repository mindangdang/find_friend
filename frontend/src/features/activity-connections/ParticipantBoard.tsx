import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Avatar } from '@/components/photos';
import { Badge, Button, Card, Choice, ErrorText, Field, Heading, NavRow, Row, Skeleton, T } from '@/components/ui';
import { peopleHref } from '@/features/people-discovery/api';
import { conversationHref, useActivityConnectionWrite, useParticipantBoard, type ActivityScope, type Candidate } from './api';

const filters = [
  ['all', '전체'], ['peers', '비슷한 나이'], ['common', '공통 관심사'], ['new', '첫 참여'],
  ['met', '만났던 사람'], ['confirmed', '이번 회차 확정'], ['saved', '저장'],
] as const;
const pageSize = 8;

export function ParticipantBoard({ scope, id, active = true, available = true }: {
  scope: ActivityScope; id: string; active?: boolean; available?: boolean;
}) {
  const [filter, setFilter] = useState('all');
  const [offset, setOffset] = useState(0);
  const [selected, select] = useState<{ id: string; from: 'recommended' | 'all' }>();
  const [min, setMin] = useState('');
  const [max, setMax] = useState('');
  const [ages, setAges] = useState<{ minAge?: number; maxAge?: number }>();
  const invalidAges = [min, max].some((age) => age !== '' && (!/^\d+$/.test(age) || +age < 19 || +age > 120))
    || Boolean(min && max && +min > +max);
  const query = useParticipantBoard(scope, id, filter === 'saved' ? 'all' : filter, offset, active, ages);
  const board = query.error ? undefined : query.data;
  const people = filter === 'saved' ? board?.saved.slice(offset, offset + pageSize) : board?.people;
  const more = filter === 'saved' ? (board?.saved.length ?? 0) > offset + pageSize : board?.more;
  const person = (selected?.from === 'recommended' ? board?.recommended : people)?.find((candidate) => candidate.id === selected?.id);
  const selectFrom = (from: 'recommended' | 'all', candidate?: string) => select(candidate ? { id: candidate, from } : undefined);
  return <Card>
    <Heading title="참가자 정보판" />
    {!active && <T>로그인하면 이 활동에서 공개에 동의한 참가자를 볼 수 있어요.</T>}
    {active && query.isPending && <Skeleton count={1} />}
    <ErrorText error={query.error} retry={() => void query.refetch()} />
    {board?.open === false && <T>가입 전 참가자 공개가 열려 있지 않아요.</T>}
    {board?.open && <>
      <Row style={styles.wrap}>
        <Badge tone="success">공개 동의 {board.publicCount}명</Badge>
      </Row>
      {board.recommended.length > 0 && filter === 'all' && offset === 0 && !ages && <>
        <T type="h3">함께 알아보기</T>
        <T type="small">공개한 나이와 공통 관심사, 함께한 활동을 바탕으로 골랐어요.</T>
        <CandidateGrid people={board.recommended} select={(candidate) => selectFrom('recommended', candidate)}
          selected={selected?.from === 'recommended' ? selected.id : undefined} />
        {person && selected?.from === 'recommended' &&
          <CandidateActions key={person.id} person={person} id={id} scope={scope} available={available} />}
      </>}
      <T type="h3">공개 참가자 둘러보기</T>
      <Row style={styles.wrap}>{filters.filter(([key]) => key !== 'confirmed' || scope === 'program').map(([value, label]) =>
        <Choice key={value} label={label} active={filter === value} onPress={() => {
          setFilter(value); setOffset(0); select(undefined);
          if (value === 'saved') { setAges(undefined); setMin(''); setMax(''); }
        }} />)}</Row>
      {filter !== 'saved' && <>
        <View style={styles.ageFields}>
          <Field label="최소 공개 나이" value={min} onChangeText={setMin} maxLength={3} keyboardType="number-pad" />
          <Field label="최대 공개 나이" value={max} onChangeText={setMax} maxLength={3} keyboardType="number-pad" />
        </View>
        <Button label="나이 범위 적용" compact variant="secondary" disabled={invalidAges} onPress={() => {
          setAges(min || max ? { minAge: min ? +min : undefined, maxAge: max ? +max : undefined } : undefined);
          setOffset(0);
          select(undefined);
        }} />
        {invalidAges && <T type="small">19세부터 120세 사이의 범위를 입력해 주세요.</T>}
      </>}
      {people?.length ? <CandidateGrid people={people} select={(candidate) => selectFrom('all', candidate)}
        selected={selected?.from === 'all' ? selected.id : undefined} /> :
        <T>{filter === 'saved' ? '이 활동에서 저장한 참가자가 없어요.' : '이 조건에서 볼 수 있는 참가자가 없어요.'}</T>}
      {person && selected?.from === 'all' &&
        <CandidateActions key={person.id} person={person} id={id} scope={scope} available={available} />}
      {(offset > 0 || more) && <Row style={styles.wrap}>
        {offset > 0 && <Button label="이전 참가자" variant="secondary" onPress={() => { setOffset(offset - pageSize); select(undefined); }} />}
        {more && <Button label="다음 참가자" variant="secondary" onPress={() => { setOffset(offset + pageSize); select(undefined); }} />}
      </Row>}
      <NavRow href={conversationHref(scope, id)} title="참여 전 활동 대화" subtitle="초보자 질문, 준비물, 운영자 공지" icon="message-circle" />
    </>}
    {active && scope === 'program' && <NavRow href={peopleHref(scope, id)} title="이 프로그램에서 사람 찾기" icon="users" />}
  </Card>;
}

function CandidateGrid({ people, select, selected }: { people: Candidate[]; select: (id?: string) => void; selected?: string }) {
  return <View style={styles.grid}>{people.map((person) => <View key={person.id} style={styles.tile}>
    <Avatar path={person.photo} name={person.nickname} size={88} />
    <T type="h3">{person.nickname}{person.age === null ? '' : ' · ' + person.age + '세'}</T>
    <T type="small" numberOfLines={2}>{person.interests.slice(0, 3).join(' · ') || '공개 관심사 없음'}</T>
    <Button label={person.nickname + ' 보기'} compact variant={selected === person.id ? 'primary' : 'secondary'}
      onPress={() => select(selected === person.id ? undefined : person.id)} />
  </View>)}</View>;
}

function CandidateActions({ person, id, scope, available }: { person: Candidate; id: string; scope: ActivityScope; available: boolean }) {
  const [draft, setDraft] = useState('');
  const [showMessage, setShowMessage] = useState(false);
  const [status, setStatus] = useState('');
  const write = useActivityConnectionWrite();
  const body = { peer: person.id, scope, context: id };
  return <Card>
    <Heading title={person.nickname} subtitle={person.bio || undefined} />
    <Row style={styles.wrap}>
      {person.met && <Badge>함께한 기록 있음</Badge>}
      {person.newcomer && <Badge>확인된 이전 참석 없음</Badge>}
    </Row>
    <Button label={person.saved ? '저장 취소' : '이 활동에 참가자 저장'} variant="secondary" busy={write.isPending}
      onPress={() => write.mutate({ action: 'save', body: { ...body, enabled: !person.saved } })} />
    {person.contact && (showMessage ? <>
      <Field label="활동과 관련된 호감 메시지" value={draft} onChangeText={setDraft} maxLength={160} multiline
        placeholder="저도 이번 활동에 관심 있어요." />
      <Button label="호감 메시지 보내기" icon="send" disabled={!draft.trim()} busy={write.isPending}
        onPress={() => write.mutate({ action: 'introduce', body: { ...body, text: draft } }, {
          onSuccess: () => { setStatus('호감 메시지를 보냈어요. 대화에서 응답을 확인할 수 있어요.'); setShowMessage(false); },
        })} />
    </> : <Button label="호감 메시지 쓰기" variant="secondary" icon="message-circle" onPress={() => setShowMessage(true)} />)}
    {available && scope === 'program' && <NavRow title="이 활동 함께 참여 제안" icon="users"
      href={{ pathname: '/joint-experience', params: { cohort: id, peer: person.id, scope, scopeId: id } }} />}
    <NavRow title={person.nickname + '님과 알아가기'} icon="user" href={peopleHref(scope, id, person.id)} />
    {status ? <T accessibilityLiveRegion="polite">{status}</T> : null}
    <ErrorText error={write.error} />
  </Card>;
}

const styles = StyleSheet.create({
  wrap: { flexWrap: 'wrap', gap: 8 },
  ageFields: { gap: 8 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  tile: { flexBasis: 138, flexGrow: 1, maxWidth: 206, minWidth: 0, gap: 5, alignItems: 'flex-start' },
});
