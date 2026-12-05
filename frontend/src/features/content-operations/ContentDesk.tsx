import { useState } from 'react';
import { z } from 'zod';
import { Badge, Button, Card, Choice, ErrorText, Field, Heading, Row, Screen, Skeleton, T } from '@/components/ui';
import { activitySchema } from '@/features/activities/api';
import { dateLabel, parseSeoul, seoulInput } from '@/lib/format';
import { IntentCatalogDesk } from './IntentCatalogDesk';
import { flagSchema, jobSchema, metricsSchema, reportSchema, sourceSchema, useContentOperation, useOperationItem, useOperationWrite, type EditableActivity } from './api';

const queueSchema = z.array(activitySchema);
const tabs = [['queue', '검토 대기열'], ['catalog', '만남 활동 카탈로그'], ['sources', '출처'], ['jobs', '수집 작업'], ['reports', '콘텐츠 신고'], ['metrics', '지표와 공개 설정']] as const;
const statusLabels: Record<string, string> = {
  DRAFT: '초안', INGESTED: '수집됨', NEEDS_REVIEW: '검토 대기', VERIFIED: '검증됨', PUBLISHED: '게시 중',
  EXPIRED: '기한 종료', CANCELLED: '행사 취소', ARCHIVED: '보관',
};
const transitions: Record<string, [string, string][]> = {
  DRAFT: [['archive', '보관']], INGESTED: [['verify', '출처와 내용을 확인했어요']],
  NEEDS_REVIEW: [['verify', '출처와 내용을 확인했어요'], ['archive', '보관']],
  VERIFIED: [['publish', '게시'], ['review', '편집으로 되돌리기']],
  PUBLISHED: [['review', '게시 중단'], ['feature', '추천 지정'], ['unfeature', '추천 해제']],
  EXPIRED: [['archive', '보관']], CANCELLED: [['archive', '보관']],
};

export function ContentDesk({ superAdmin }: { superAdmin: boolean }) {
  const [tab, setTab] = useState<typeof tabs[number][0]>('queue');
  const [selected, setSelected] = useState<string>();
  const [offset, setOffset] = useState(0);
  const queue = useContentOperation('queue', queueSchema, tab === 'queue', { offset });
  const jobs = useContentOperation('jobs', jobSchema, tab === 'jobs');
  const reports = useContentOperation('reports', reportSchema, tab === 'reports');
  const sources = useContentOperation('sources', sourceSchema, true);
  const flags = useContentOperation('flags', flagSchema, superAdmin && tab === 'metrics');
  const metrics = useContentOperation('metrics', metricsSchema, superAdmin && tab === 'metrics');
  const write = useOperationWrite();
  const [confirm, setConfirm] = useState('');
  function change(action: string, id?: string, name?: string, enabled?: boolean) {
    const key = [action, id, name].join(':');
    if (confirm !== key) { setConfirm(key); return; }
    write.mutate({ action, body: { id, name, enabled, confirmed: true } }, { onSuccess: () => setConfirm('') });
  }
  return <Screen back pageWidth={850}>
    <Heading title="콘텐츠 운영" />
    <Row style={{ flexWrap: 'wrap' }}>{tabs.filter(([id]) => id !== 'metrics' || superAdmin).map(([id, label]) =>
      <Choice key={id} label={label} active={tab === id} onPress={() => { setSelected(undefined); setConfirm(''); setTab(id); }} />)}</Row>
    {tab === 'queue' && <>
      <Button label="새 콘텐츠 작성" variant="secondary" icon="plus" onPress={() => setSelected('new')} />
      {selected ? <Editor key={selected} id={selected} sources={sources.data ?? []} cancel={() => setSelected(undefined)} /> :
        queue.isPending ? <Skeleton /> : queue.data?.map((item) => <Card key={item.id}>
          <Badge>{statusLabels[item.status] ?? item.status}</Badge><T type="h3">{item.title}</T><T>{item.source} · {item.region}</T>
          <Row style={{ flexWrap: 'wrap' }}>
            {['DRAFT', 'INGESTED', 'NEEDS_REVIEW'].includes(item.status) && <Button label="편집" variant="ghost" onPress={() => setSelected(item.id)} />}
            {[...(transitions[item.status] ?? []), ...(item.kind === 'EVENT' && ['VERIFIED', 'PUBLISHED'].includes(item.status) ?
              [['cancel', '행사 취소']] : [])].map(([action, label]) => <Button key={action}
              label={confirm === [action, item.id, undefined].join(':') ? label + ' 확인' : label} variant="secondary"
              busy={write.isPending} onPress={() => change(action, item.id)} />)}
          </Row>
        </Card>)}
      {!selected && <Row>
        {offset > 0 && <Button label="이전 페이지" variant="ghost" onPress={() => setOffset((page) => page - 25)} />}
        {queue.data?.length === 25 && offset < 500 && <Button label="다음 페이지" variant="ghost" onPress={() => setOffset((page) => page + 25)} />}
      </Row>}
    </>}
    {tab === 'catalog' && <IntentCatalogDesk />}
    {tab === 'sources' && <Card><T type="h3">등록된 출처</T>
      {sources.data?.map((item) => <T key={item.id}>{item.title} · {item.license} · {item.host ?? '내부 작성'} · {item.enabled ? '사용 중' : '중지'}</T>)}
    </Card>}
    {tab === 'jobs' && <Card><T type="h3">최근 수집 결과</T>
      {jobs.data?.length ? jobs.data.map((item) => <T key={item.id}>{item.slot} · {item.source_id} · {item.status} · {item.imported}개
        {item.failure ? ' · ' + item.failure : ''}</T>) : <T>등록된 수집 작업이 없어요.</T>}
    </Card>}
    {tab === 'reports' && <Card><T type="h3">신고된 콘텐츠</T>
      {reports.data?.length ? reports.data.map((item) => <T key={item.id}>{item.title} · {item.count}건</T>) : <T>접수된 신고가 없어요.</T>}
    </Card>}
    {tab === 'metrics' && <>
      {metrics.data && <Card><T type="h3">월간 반복 오프라인 만남</T><T>{dateLabel(metrics.data.from)}부터 {metrics.data.repeatOfflineUsers}명</T>
        <T>인증된 실제 참석을 집계하며 Mock 인증 계정은 제외해요.</T>
        {Object.entries(metrics.data.events).map(([event, total]) => <T key={event}>{event} · {total}건</T>)}
      </Card>}
      {flags.data && <Card><T type="h3">공개 설정</T>{Object.entries(flags.data).map(([name, enabled]) => <Row key={name} style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <T>{name} · {enabled ? '공개' : '꺼짐'}</T>
        <Button label={confirm === ['flag', undefined, name].join(':') ? '변경 확인' : enabled ? '끄기' : '공개하기'}
          variant="secondary" busy={write.isPending} onPress={() => change('flag', undefined, name, !enabled)} />
      </Row>)}</Card>}
    </>}
    <ErrorText error={write.error ?? queue.error ?? jobs.error ?? reports.error ?? sources.error ?? flags.error ?? metrics.error} />
  </Screen>;
}

function Editor({ id, sources, cancel }: { id: string; sources: z.infer<typeof sourceSchema>; cancel: () => void }) {
  const item = useOperationItem(id === 'new' ? '' : id);
  return item.error ? <ErrorText error={item.error} /> : id !== 'new' && !item.data ? <Skeleton /> :
    <EditForm initial={item.data} sources={sources} close={cancel} />;
}

const fields = [
  ['title', '제목'], ['summary', '소개'], ['region', '지역'], ['place', '장소'], ['address', '공개 장소 주소'],
  ['lat', '공개 장소 위도'], ['lon', '공개 장소 경도'], ['sourceUrl', '공식 출처 주소'], ['bookingUrl', '예약 링크'],
  ['startsAt', '시작 (서울 시간)'], ['endsAt', '종료 (서울 시간)'], ['hours', '운영 시간'],
  ['costMin', '최소 비용'], ['costMax', '최대 비용'], ['duration', '소요 시간 (분)'], ['steps', '순서 (한 줄에 하나)'],
  ['supplies', '준비물 (한 줄에 하나)'], ['roles', '준비 역할 (한 줄에 하나)'], ['alternative', '대안'],
  ['firstMeetingTip', '첫 만남 팁'], ['safety', '안전 안내'],
] as const;

function EditForm({ initial, sources, close }: { initial?: EditableActivity; sources: z.infer<typeof sourceSchema>; close: () => void }) {
  const [kind, setKind] = useState(initial?.kind ?? 'ACTIVITY_RECIPE');
  const [sourceId, setSource] = useState(initial?.sourceId ?? 'editorial');
  const [category, setCategory] = useState(initial?.category ?? 'culture');
  const [image, setImage] = useState(initial?.image ?? '');
  const [indoors, setIndoors] = useState(Boolean(initial?.indoors));
  const [reservation, setReservation] = useState(Boolean(initial?.reservation));
  const [values, setValues] = useState(() => Object.fromEntries(fields.map(([name]) => {
    const value = initial?.[name];
    return [name, Array.isArray(value) ? value.join('\n') : typeof value === 'string' && (name === 'startsAt' || name === 'endsAt')
      ? seoulInput(new Date(value)) : value?.toString() ?? ''];
  })));
  const [error, setError] = useState('');
  const write = useOperationWrite();
  function save() {
    const startsAt = parseSeoul(values.startsAt);
    const endsAt = parseSeoul(values.endsAt);
    if ((values.startsAt && !startsAt) || (values.endsAt && !endsAt)) { setError('YYYY-MM-DD HH:MM 형식의 서울 시간을 입력해 주세요.'); return; }
    const textFields = Object.fromEntries(Object.entries(values).map(([name, value]) => [name, value.trim() || null]));
    const lines = (field: string) => values[field].split('\n').map((line) => line.trim()).filter(Boolean);
    setError('');
    write.mutate({ action: 'draft', body: { id: initial?.id, revision: initial?.revision, activity: {
      ...textFields, kind, sourceId, category, startsAt, endsAt, indoors, reservation, image: image || null,
      steps: lines('steps'), supplies: lines('supplies'), roles: lines('roles'),
    } } }, { onSuccess: close });
  }
  return <Card>
    <T type="h3">{initial ? '콘텐츠 편집' : '새 콘텐츠 작성'}</T>
    <Row style={{ flexWrap: 'wrap' }}>
      <Choice label="활동 레시피" active={kind === 'ACTIVITY_RECIPE'} onPress={() => setKind('ACTIVITY_RECIPE')} />
      <Choice label="행사" active={kind === 'EVENT'} onPress={() => setKind('EVENT')} />
      <Choice label="실내" active={indoors} onPress={() => setIndoors(!indoors)} />
      <Choice label="예약 필요" active={reservation} onPress={() => setReservation(!reservation)} />
    </Row>
    {!initial && <Row style={{ flexWrap: 'wrap' }}>{sources.filter((item) => item.enabled).map((item) =>
      <Choice key={item.id} label={item.title} active={sourceId === item.id} onPress={() => setSource(item.id)} />)}</Row>}
    <Row style={{ flexWrap: 'wrap' }}>{Object.entries({ outdoor: '야외', market: '마켓', photo: '사진', culture: '문화', indoor: '실내 활동', food: '먹거리' }).map(([id, label]) =>
      <Choice key={id} label={label} active={category === id} onPress={() => setCategory(id)} />)}</Row>
    <Row><Choice label="이미지 없이" active={!image} onPress={() => setImage('')} />
      <Choice label="카페 예시 이미지" active={image === 'cafe'} onPress={() => setImage('cafe')} /></Row>
    {fields.map(([id, label]) => <Field key={id} label={label} value={values[id]}
      onChangeText={(value) => setValues((previous) => ({ ...previous, [id]: value }))}
      multiline={['summary','steps','supplies','roles','alternative','firstMeetingTip','safety'].includes(id)} />)}
    <Button label="검토 대기열에 저장" icon="save" disabled={!values.title.trim() || !values.summary.trim()} busy={write.isPending} onPress={save} />
    <Button label="편집 닫기" variant="ghost" onPress={close} />
    <ErrorText error={error || write.error} />
  </Card>;
}
