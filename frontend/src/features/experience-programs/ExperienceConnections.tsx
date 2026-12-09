import { useState } from 'react';
import { useCrossGroupPeers, useFriendAction, useFriendWallet } from '@/features/friend-groups/api';
import { SafetyForm } from '@/features/activity-connections/SafetyForm';
import { Avatar } from '@/components/photos';
import { Badge, Button, Card, Choice, Empty, ErrorText, Field, NavRow, Row, Skeleton, T } from '@/components/ui';
import { useCommunityQuality, useConnectionUpdate, useOperatorQuality, useRecall, useSessionConnection, useSessionReportTargets,
  type RecallFilters, type Scores } from './connections-api';
import { prepareRecall, recallFromText } from './recall';

const labels: Record<keyof Scores, string> = {
  fun: '활동 자체의 재미', welcome: '새 참가자에 대한 배려', exchange: '자연스러운 교류',
  host: '운영자의 진행', repeat: '다시 참여할 의향',
};
const keys = Object.keys(labels) as (keyof Scores)[];
const initialRatings = { fun: 0, welcome: 0, exchange: 0, host: 0, repeat: 0 };

export function AfterActivity({ session, initial }: { session: string; initial?: 'recall' }) {
  const status = useSessionConnection(session);
  const [mode, setMode] = useState<'recall' | 'review' | 'report' | undefined>(initial);
  const data = status.error ? undefined : status.data;
  return <>
    <Row style={{ flexWrap: 'wrap' }}>
      <Choice label={data?.ended ? '그때 만났던 사람 찾기' : '지금 함께하는 사람 찾기'} active={mode === 'recall'} onPress={() => setMode(mode === 'recall' ? undefined : 'recall')} />
      {data?.ended && <Choice label={data.review ? '내 활동 평가' : '오늘 활동은 어땠나요?'} active={mode === 'review'}
        onPress={() => setMode(mode === 'review' ? undefined : 'review')} />}
      {data && <Choice label="활동 중 행동 신고" active={mode === 'report'} onPress={() => setMode(mode === 'report' ? undefined : 'report')} />}
    </Row>
    <ErrorText error={status.error} retry={() => void status.refetch()} />
    {mode && status.isPending && <Skeleton count={1} />}
    {data && mode === 'recall' && <ParticipantRecall session={session} searchable={data.searchable} ended={data.ended} />}
    {data?.ended && mode === 'review' && <QualityForm session={session} saved={data.review} />}
    {data && mode === 'report' && <SessionSafety session={session} close={() => setMode(undefined)} />}
  </>;
}

function SessionSafety({ session, close }: { session: string; close: () => void }) {
  const targets = useSessionReportTargets(session, true);
  const [target, setTarget] = useState<string>();
  return <Card>
    <T type="h3">누구의 행동을 신고하나요?</T>
    <Row style={{ flexWrap: 'wrap' }}>
      <Choice label="활동 운영자" active={target === 'operator'} onPress={() => setTarget('operator')} />
      {targets.data?.map((person) => <Choice key={person.id} label={person.nickname} active={target === person.id} onPress={() => setTarget(person.id)} />)}
    </Row>
    <ErrorText error={targets.error} retry={() => void targets.refetch()} />
    {target ? <PastReport key={target} session={session} peer={target === 'operator' ? undefined : target} close={close} /> : null}
  </Card>;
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

function ParticipantRecall({ session, searchable, ended }: { session: string; searchable: boolean; ended: boolean }) {
  const [text, setText] = useState('');
  const [filters, setFilters] = useState<RecallFilters>();
  const [message, setMessage] = useState('');
  const [parsing, setParsing] = useState(false);
  const [report, setReport] = useState<string>();
  const [expanded, setExpanded] = useState<string>();
  const read = useRecall(session, filters);
  const write = useConnectionUpdate();
  const groupPeers = useCrossGroupPeers(session, ended && Boolean(filters));
  const wallet = useFriendWallet(Boolean(groupPeers.data?.length));
  const send = useFriendAction();
  const [sentPeer, setSentPeer] = useState<string>();
  const cost = wallet.data?.cost.recall;
  const search = async (basic = false) => {
    setParsing(true);
    setMessage('');
    try {
      const result = basic ? { filters: recallFromText(text), model: false } : await prepareRecall(text);
      if (text.trim() && !result.filters.terms?.length && !result.filters.nickname && !result.filters.samePod && !result.filters.minAge) {
        setFilters(undefined);
        setMessage('공개 관심사, 공개 나이 또는 같은 소그룹 여부를 넣어 주세요.');
        return;
      }
      setFilters(result.filters);
      setExpanded(undefined);
      setMessage(result.model ? '문장에서 공개 프로필 조건을 찾아 검색했어요.' : '입력한 공개 정보로 기본 검색했어요.');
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
    <Row style={{ flexWrap: 'wrap' }}>
      <Button label="조건만으로 찾기" variant="secondary" compact busy={parsing || read.isFetching} onPress={() => void search(true)} />
      {filters && <Button label="검색 조건 지우기" variant="ghost" compact onPress={() => { setText(''); setFilters(undefined); setMessage(''); }} />}
    </Row>
    {filters && <T type="small">{
      [filters.nickname && '닉네임 ' + filters.nickname, filters.minAge != null && filters.maxAge != null && filters.minAge + '–' + filters.maxAge + '세',
        filters.samePod && '같은 소그룹', ...(filters.terms ?? [])].filter(Boolean).join(' · ') || '같이 참석한 공개 프로필'
    }</T>}
    {message && <T accessibilityLiveRegion="polite">{message}</T>}
    <ErrorText error={read.error ?? write.error ?? send.error} retry={read.error && filters ? () => void read.refetch() : undefined} />
    {filters && !read.error && read.data?.length === 0 && <Empty title="일치하는 공동 참석자가 없어요" icon="users">
      <T type="small">닉네임이나 관심사를 하나만 넣어 다시 찾아보세요.</T>
    </Empty>}
    {!read.error && read.data?.map((person) => <Card key={person.id}>
      <Row><Avatar path={person.photo} name={person.nickname} size={44} />
        <Choice label={person.nickname + (person.age !== null ? ' · ' + person.age + '세' : '')}
          accessibilityLabel={person.nickname + ' 공개 프로필'} active={expanded === person.id} icon={expanded === person.id ? 'chevron-up' : 'chevron-down'}
          onPress={() => setExpanded(expanded === person.id ? undefined : person.id)} />
      </Row>
      <T type="small">{person.matches.length ? person.matches.join(' · ') : '같은 회차에 참석'}</T>
      {expanded === person.id && <>
      {person.interests.length > 0 && <T type="small">{person.interests.join(' · ')}</T>}
      {person.bio ? <T>{person.bio}</T> : null}
      {person.mutual && <Badge tone="success">서로 다시 만나고 싶어 해요</Badge>}
      {ended &&
      <Button label={person.selected ? '내 관심 철회' : '다시 만나고 싶어요'} variant="secondary" compact
        disabled={!searchable && !person.selected} busy={write.isPending}
        onPress={() => write.mutate({ action: 'interest', body: { session, peer: person.id, enabled: !person.selected } })} />}
      {groupPeers.data?.includes(person.id) && cost != null && <>
        <Button label={sentPeer === person.id ? '관심을 보냈어요' : '다른 그룹 친구에게 관심 · ' + cost + 'P'}
          variant="secondary" compact busy={send.isPending} disabled={sentPeer === person.id || (wallet.data?.balance ?? 0) < cost}
          onPress={() => send.mutate({ rpc: 'friend_points', action: 'interest', body: { id: session, scope: 'recall', peer: person.id } },
            { onSuccess: () => setSentPeer(person.id) })} />
        <T type="small">상대가 수락하면 대화에서 후속 활동을 이야기할 수 있어요.</T>
      </>}
      <Button label="참가자 신고" variant="ghost" compact onPress={() => setReport(person.id)} />
      {report === person.id && <PastReport session={session} peer={person.id} close={() => setReport(undefined)} />}
      {person.mutual && <NavRow title="활동 같이할래요?" icon="calendar"
        href={{ pathname: '/joint-experience', params: { peer: person.id, scope: 'recall', scopeId: session } }} />}
      </>}
    </Card>)}
    {ended && searchable && <T type="small">내 관심은 서로 선택했을 때만 보여요. 회차마다 세 명까지 선택할 수 있어요.</T>}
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
