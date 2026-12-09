import { useState } from 'react';
import { SafetyForm } from '@/features/activity-connections/SafetyForm';
import { Badge, Button, Choice, Empty, ErrorText, Field, NavRow, Row, Skeleton, T } from '@/components/ui';
import { useCommunityQuality, useConnectionUpdate, useOperatorQuality, useRecall, useSessionConnection,
  type RecallFilters, type Scores } from './connections-api';
import { prepareRecall } from './recall';

const labels: Record<keyof Scores, string> = {
  fun: '활동 자체의 재미', welcome: '새 참가자에 대한 배려', exchange: '자연스러운 교류',
  host: '운영자의 진행', repeat: '다시 참여할 의향',
};
const keys = Object.keys(labels) as (keyof Scores)[];
const initialRatings = { fun: 0, welcome: 0, exchange: 0, host: 0, repeat: 0 };

export function AfterActivity({ session }: { session: string }) {
  const status = useSessionConnection(session);
  const [mode, setMode] = useState<'recall' | 'review' | 'report'>();
  const data = status.error ? undefined : status.data;
  return <>
    <T type="h3" accessibilityRole="header">활동 마무리</T>
    <Row style={{ flexWrap: 'wrap' }}>
      <Choice label="참가자 다시 찾기" active={mode === 'recall'} onPress={() => setMode(mode === 'recall' ? undefined : 'recall')} />
      <Choice label={data?.review ? '내 활동 평가' : '활동 평가하기'} active={mode === 'review'}
        onPress={() => setMode(mode === 'review' ? undefined : 'review')} />
      {data && <Choice label="지난 활동 신고" active={mode === 'report'} onPress={() => setMode(mode === 'report' ? undefined : 'report')} />}
    </Row>
    <ErrorText error={status.error} retry={() => void status.refetch()} />
    {mode && status.isPending && <Skeleton count={1} />}
    {data && mode === 'recall' && <ParticipantRecall session={session} searchable={data.searchable} />}
    {data && mode === 'review' && <QualityForm session={session} saved={data.review} />}
    {data && mode === 'report' && <PastReport session={session} close={() => setMode(undefined)} />}
  </>;
}

function PastReport({ session, peer, close }: { session: string; peer?: string; close: () => void }) {
  const write = useConnectionUpdate();
  return <>
    {write.isSuccess ? <T accessibilityLiveRegion="polite">신고가 접수됐어요.</T>
      : <SafetyForm busy={write.isPending} allowBlock={Boolean(peer)} cancel={close}
        submit={(details) => write.mutate({ action: 'report_session', body: { session, peer, ...details } })} />}
    <ErrorText error={write.error} />
  </>;
}

function ParticipantRecall({ session, searchable }: { session: string; searchable: boolean }) {
  const [text, setText] = useState('');
  const [filters, setFilters] = useState<RecallFilters>();
  const [message, setMessage] = useState('');
  const [parsing, setParsing] = useState(false);
  const [report, setReport] = useState<string>();
  const read = useRecall(session, filters);
  const write = useConnectionUpdate();
  const search = async () => {
    setParsing(true);
    setMessage('');
    try {
      const result = await prepareRecall(text);
      if (text.trim() && !result.filters.terms?.length && !result.filters.nickname && !result.filters.samePod && !result.filters.minAge) {
        setFilters(undefined);
        setMessage('공개 관심사, 공개 나이 또는 같은 소그룹 여부를 넣어 주세요.');
        return;
      }
      setFilters(result.filters);
      setMessage(result.model ? '문장에서 공개 프로필 조건을 찾아 검색했어요.' : '');
    } catch (error) {
      setFilters(undefined);
      setMessage(error instanceof Error ? error.message : '검색 문장을 확인해 주세요.');
    } finally {
      setParsing(false);
    }
  };
  return <>
    <T>이 회차 검색을 허용하면 같이 참석한 사람에게 공개 프로필을 보여줘요.</T>
    <Button label={searchable ? '이 회차 검색 공개 끄기' : '이 회차 검색 공개 켜기'}
      variant="secondary" compact busy={write.isPending} onPress={() => write.mutate({ action: 'consent', body: { session, enabled: !searchable } })} />
    <Field label="기억나는 공개 정보" value={text} onChangeText={setText} maxLength={160}
      placeholder="예: 같은 소그룹에서 보드게임을 좋아하던 사람" />
    <Button label="공동 참석자 검색" icon="search" busy={parsing || read.isFetching} onPress={() => void search()} />
    {message && <T accessibilityLiveRegion="polite">{message}</T>}
    <ErrorText error={read.error ?? write.error} />
    {filters && !read.error && read.data?.length === 0 && <Empty title="일치하는 공동 참석자가 없어요" icon="users" />}
    {!read.error && read.data?.map((person) => <Row key={person.id} style={{ flexWrap: 'wrap', alignItems: 'flex-start' }}>
      <T type="h3">{person.nickname}{person.age !== null ? ' · ' + person.age + '세' : ''}</T>
      {person.samePod && <Badge>같은 소그룹</Badge>}
      {person.interests.length > 0 && <T type="small">{person.interests.join(' · ')}</T>}
      {person.bio ? <T>{person.bio}</T> : null}
      {person.mutual && <Badge tone="success">서로 다시 만나고 싶어요</Badge>}
      <Button label={person.selected ? '내 관심 철회' : '다시 만나고 싶어요'} variant="secondary" compact
        disabled={!searchable && !person.selected} busy={write.isPending}
        onPress={() => write.mutate({ action: 'interest', body: { session, peer: person.id, enabled: !person.selected } })} />
      <Button label="참가자 신고" variant="ghost" compact onPress={() => setReport(person.id)} />
      {report === person.id && <PastReport session={session} peer={person.id} close={() => setReport(undefined)} />}
      {person.mutual && <NavRow title={person.nickname + '님과 다음 활동 찾기'} icon="calendar"
        href={{ pathname: '/joint-experience', params: { peer: person.id, scope: 'recall', scopeId: session } }} />}
    </Row>)}
    {searchable && <T type="small">내 관심은 서로 선택했을 때만 보여요. 회차마다 세 명까지 선택할 수 있어요.</T>}
  </>;
}

function QualityForm({ session, saved }: { session: string; saved: (Scores & { review: string; publish: boolean }) | null }) {
  const [rating, setRating] = useState<Scores>(saved ?? initialRatings);
  const [review, setReview] = useState(saved?.review ?? '');
  const [publish, setPublish] = useState(saved?.publish ?? false);
  const [remove, setRemove] = useState(false);
  const [message, setMessage] = useState('');
  const write = useConnectionUpdate();
  return <>
    {keys.map((key) => <Row key={key} style={{ flexWrap: 'wrap' }}>
      <T>{labels[key]}</T>
      {[1, 2, 3, 4, 5].map((value) => <Choice key={value} compact label={String(value)}
        accessibilityLabel={labels[key] + ' ' + value + '점'} active={rating[key] === value}
        onPress={() => setRating({ ...rating, [key]: value })} />)}
    </Row>)}
    <Field label="후기 (선택)" value={review} onChangeText={setReview} maxLength={500} multiline />
    {review.trim() && <Choice label="공개 후기로 공유" active={publish} onPress={() => setPublish(!publish)} />}
    <Button label="활동 평가 저장" disabled={keys.some((key) => rating[key] === 0)} busy={write.isPending}
      onPress={() => write.mutate({ action: 'review', body: { ...rating, session, review, publish: publish && Boolean(review.trim()) } },
        { onSuccess: () => setMessage('평가를 저장했어요.') })} />
    {saved && <Button label={remove ? '내 평가 삭제 확정' : '내 평가 삭제'} variant="ghost" compact busy={write.isPending}
      onPress={() => remove ? write.mutate({ action: 'delete_review', body: { session } }, {
        onSuccess: () => { setRating(initialRatings); setReview(''); setPublish(false); setRemove(false); setMessage('평가를 삭제했어요.'); },
      }) : setRemove(true)} />}
    {message && <T accessibilityLiveRegion="polite">{message}</T>}
    <ErrorText error={write.error} />
  </>;
}

function QualityValues({ data }: { data: { state: string; count: number | null; scores: Scores | null } }) {
  if (!data.scores) return <T type="small">{data.state === 'none' ? '아직 운영자가 확인한 참석자의 평가가 없어요.' : '참석자 평가를 모으고 있어요.'}</T>;
  const values = data.scores;
  return <>
    <T>실제 참석자 {data.count}명 응답</T>
    <Row style={{ flexWrap: 'wrap' }}>{keys.map((key) => <Badge key={key}>{labels[key]} {values[key].toFixed(1)} / 5</Badge>)}</Row>
  </>;
}

export function CommunityPreview({ cohort }: { cohort: string }) {
  const quality = useCommunityQuality([cohort]);
  const data = quality.data?.[0]?.quality;
  if (!data) return null;
  return <>
    <T type="h3" accessibilityRole="header">참석자가 말하는 활동</T>
    <QualityValues data={data} />
    {data.reviews.map((review, index) => <T key={index}>{review}</T>)}
  </>;
}

export function OperatorQuality({ cohort }: { cohort: string }) {
  const quality = useOperatorQuality(cohort);
  const data = quality.error ? undefined : quality.data;
  return <>
    <T type="h3" accessibilityRole="header">참석자가 평가한 활동</T>
    <ErrorText error={quality.error} retry={() => void quality.refetch()} />
    {data && <QualityValues data={data} />}
    {data?.repeatRate != null && <T>같은 프로그램에 실제로 다시 참석한 비율 {data.repeatRate}%</T>}
  </>;
}
