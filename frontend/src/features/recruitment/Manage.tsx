import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Badge, Button, Card, Choice, Empty, ErrorText, Field, Heading, NavRow, Row, Screen, Skeleton, T, useColors } from '@/components/ui';
import { useIntentCatalog } from '@/features/meeting-intents/api';
import { frequencyLabels, matchingActivities } from '@/features/meeting-intents/contract';
import { lifestyleLabel } from '@/features/social-profile/lifestyle';
import { idSchema } from '@/infrastructure/supabase/contracts';
import { useApp } from '@/lib/api';
import { useRecruitment, useRecruitmentWrite } from './api';
import { statusLabels, type Application, type RecruitmentSettings } from './contract';

const settingsLabels = { CLOSED: '모집 종료', PAUSED: '모집 일시 중지', OPEN: '모집 시작' } as const;
const currentLabels = { CLOSED: '모집 안 함', PAUSED: '일시 중지', OPEN: '모집 중' } as const;

function Review({ item }: { item: Application }) {
  const colors = useColors();
  const review = useRecruitmentWrite('review');
  const refresh = useRecruitmentWrite('refresh');
  const person = item.applicant;
  return <Card>
    <T type="h3" accessibilityRole="header">{person?.nickname ?? '가입 신청'}</T>
    <Badge>{item.status === 'DECLINED' ? '검토 완료' : statusLabels[item.status]}</Badge>
    {person && <>
      <T>{person.region} · {person.age}세</T>
      {Boolean(person.bio) && <T>{person.bio}</T>}
      {person.commonInterests.length > 0 && <T type="small">공통 관심사 · {person.commonInterests.join(' · ')}</T>}
      {item.lifestyle.length > 0 && <Row style={{ flexWrap: 'wrap' }}>
        {item.lifestyle.map((field) => <Badge key={field.key} tone={field.common ? 'strong' : 'neutral'}>
          {lifestyleLabel(field.key, field.value) ?? field.value}
        </Badge>)}
      </Row>}
      {item.wishlist.length > 0 && <T type="small">공개 위시리스트 · {item.wishlist.map((saved) => saved.title).join(' · ')}</T>}
      {item.intents.length > 0 && <T type="small">관련 만남 의도 · {item.intents.map(({ title }) => title).join(' · ')}</T>}
      {item.trust && <T type="small">확인된 만남 {item.trust.meetings}회 · 다시 만난 기록 {item.trust.repeats}회</T>}
      <NavRow href={{ pathname: '/profile/[id]', params: { id: person.id } }} title="공개 프로필 보기" icon="user" />
    </>}
    {item.message ? <T type="small">{item.message}</T> : null}
    {item.status === 'PENDING' && <>
      <T type="small" color={colors.textSecondary} accessibilityLiveRegion="polite">
        {item.qualification === 'eligible' ? '현재 가입 조건을 충족해요.' :
          item.qualification === 'checking' ? '이동시간을 확인하고 있어요.' : '현재 가입 조건을 충족하지 못해요.'}
      </T>
      {item.qualification === 'checking' && <Button label="이동시간 다시 확인" variant="secondary" compact busy={refresh.isPending}
        onPress={() => refresh.mutate({ groupId: item.groupId, applicationId: item.id })} />}
      <Row style={{ flexWrap: 'wrap' }}>
        <Button label="신청 승인" compact busy={review.isPending} disabled={item.qualification !== 'eligible'}
          onPress={() => review.mutate({ applicationId: item.id, decision: 'approve' })} />
        <Button label="신청 거절" compact variant="secondary" disabled={review.isPending}
          onPress={() => review.mutate({ applicationId: item.id, decision: 'decline' })} />
      </Row>
    </>}
    <ErrorText error={review.error ?? refresh.error} />
  </Card>;
}

function Settings({ groupId, data }: { groupId: string; data: RecruitmentSettings }) {
  const uid = useApp((state) => state.uid);
  const colors = useColors();
  const catalog = useIntentCatalog(uid ?? undefined);
  const save = useRecruitmentWrite('settings');
  const [activityIds, setActivityIds] = useState(data.activityIds);
  const [search, setSearch] = useState('');
  const [area, setArea] = useState(data.area ?? '');
  const [frequency, setFrequency] = useState(data.frequency);
  const activities = catalog.data;
  const available = activities && search.trim() ? matchingActivities(activities, search).slice(0, 8) : [];
  const update = (status: RecruitmentSettings['status']) => save.mutate({ groupId, status, activityIds, area: area.trim() || null, frequency });
  const allAgreed = data.consentCount === data.memberCount;
  return <>
    <Card>
      <Row style={{ flexWrap: 'wrap', justifyContent: 'space-between' }}>
        <T type="h3" accessibilityRole="header">모집 공개 설정</T>
        <Badge tone={data.status === 'OPEN' ? 'strong' : 'neutral'}>{currentLabels[data.status]}</Badge>
      </Row>
      <T type="small" color={colors.textSecondary}>구성원 {data.memberCount}명 중 {data.consentCount}명이 공개에 동의했어요.</T>
      <Field label="주요 활동 검색" value={search} onChangeText={setSearch} maxLength={45} placeholder="예를 들어 카공이나 산책" />
      {catalog.error && <ErrorText error={catalog.error} retry={() => void catalog.refetch()} />}
      {activityIds.length > 0 && <Row style={{ flexWrap: 'wrap' }}>
        {activityIds.map((id) => <Choice key={id} label={(activities?.activities.find((item) => item.id === id)?.label ?? id) + ' 빼기'} active
          onPress={() => setActivityIds(activityIds.filter((entry) => entry !== id))} />)}
      </Row>}
      {available.length > 0 && <Row style={{ flexWrap: 'wrap' }}>
        {available.filter(({ id }) => !activityIds.includes(id)).map((item) => <Choice key={item.id} label={item.label} active={false}
          onPress={() => { if (activityIds.length < 5) { setActivityIds([...activityIds, item.id]); setSearch(''); } }} />)}
      </Row>}
      {activityIds.length === 5 && <T type="small">활동을 최대 5개까지 등록할 수 있어요.</T>}
      {search.trim() && activities && available.length === 0 ? <T type="small">일치하는 활동이 없어요.</T> : null}
      <Field label="대략적인 활동 지역 (선택 사항)" value={area} onChangeText={setArea} maxLength={30} placeholder="예를 들어 마포구" />
      <T type="small">활동 빈도</T>
      <Row style={{ flexWrap: 'wrap' }}>
        {(Object.entries(frequencyLabels) as [keyof typeof frequencyLabels, string][]).map(([value, label]) =>
          <Choice key={value} label={label} active={frequency === value || (!frequency && value === 'undecided')}
            onPress={() => setFrequency(value === 'undecided' ? null : value)} />)}
      </Row>
      {!allAgreed && <T type="small" color={colors.textSecondary}>모든 구성원이 동의하면 모집을 시작할 수 있어요.</T>}
      <Button label={data.status === 'OPEN' ? '모집 설정 저장' : settingsLabels.OPEN} disabled={!allAgreed}
        busy={save.isPending} onPress={() => update('OPEN')} />
      {data.status !== 'OPEN' && <Button label="모집을 열지 않고 설정 저장" variant="secondary" disabled={save.isPending}
        onPress={() => update(data.status)} />}
      {data.status === 'OPEN' && <Button label={settingsLabels.PAUSED} variant="secondary" disabled={save.isPending} onPress={() => update('PAUSED')} />}
      {data.status !== 'CLOSED' && <Button label={settingsLabels.CLOSED} variant="secondary" disabled={save.isPending} onPress={() => update('CLOSED')} />}
      <ErrorText error={save.error} />
    </Card>
    <Heading title="받은 가입 신청" />
    {data.applications.length ? data.applications.map((item) => <Review key={item.id} item={item} />) :
      <Empty title="받은 가입 신청이 없어요" icon="clipboard" />}
  </>;
}

export default function Manage() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const validId = idSchema.safeParse(id).success;
  const manage = useRecruitment('manage', { groupId: id }, validId);
  const consent = useRecruitmentWrite('consent');
  const data = manage.data;
  return <Screen back pageWidth={720}>
    <Heading title="그룹 모집 설정" />
    {!validId ? <Empty title="그룹을 열 수 없어요" icon="users" /> :
      manage.isPending ? <Skeleton /> :
        manage.error ? <ErrorText error={manage.error} retry={() => void manage.refetch()} /> : data && <>
          <Card>
            <T type="h3" accessibilityRole="header">그룹 공개 동의</T>
            <T>모집을 시작하면 그룹 이름, 주요 활동, 대략적인 지역, 공개 만남 요약을 적격한 I에게 보여줘요.</T>
            <Button label={data.consent ? '모집 공개 동의 철회' : '모집 공개에 동의'} variant="secondary" busy={consent.isPending}
              onPress={() => consent.mutate({ groupId: id, agreed: !data.consent })} />
            {data.consent && <T type="small" accessibilityLiveRegion="polite">그룹 공개에 동의했어요.</T>}
            <ErrorText error={consent.error} />
          </Card>
          {data.canManage && <Settings key={id} groupId={id} data={data} />}
        </>}
  </Screen>;
}
