import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Badge, Button, Card, Choice, Empty, ErrorText, Field, Heading, Icon, NavRow, Row, Screen, Skeleton, T, useColors, type IconName } from '@/components/ui';
import { ProgramPhoto } from '@/features/experience-programs/ProgramCard';
import { useUniversalIntents } from '@/features/meeting-intents/api';
import { frequencyLabels } from '@/features/meeting-intents/contract';
import { ParticipantBoard } from '@/features/activity-connections/ParticipantBoard';
import { CommunityActivity } from '@/features/people-discovery/DiscoveryPreview';
import { idSchema } from '@/infrastructure/supabase/contracts';
import { useApp, useData } from '@/lib/api';
import { mockMode } from '@/lib/config';
import { useRecruitment, useRecruitmentWrite } from './api';
import { ApplicationStatus } from './Applications';
import { routeCriteria } from './contract';

export default function Detail() {
  const { id, criteria: param, searchId } = useLocalSearchParams<{ id: string; criteria?: string; searchId?: string }>();
  const colors = useColors();
  const uid = useApp((state) => state.uid);
  const draft = useApp((state) => searchId ? state.searches[searchId] : undefined);
  const criteria = draft ?? routeCriteria(param);
  const self = useData('self');
  const body = { groupId: id, criteria };
  const validId = idSchema.safeParse(id).success;
  const detail = useRecruitment('detail', body, validId);
  const apply = useRecruitmentWrite('apply');
  const refresh = useRecruitmentWrite('refresh');
  const [form, setForm] = useState(false);
  const [intentId, setIntentId] = useState<string>();
  const [message, setMessage] = useState('');
  const intentsQuery = useUniversalIntents(form ? uid ?? undefined : undefined);
  const { group, application, state } = detail.data ?? {};
  const candidates = (intentsQuery.data?.intents ?? []).filter((intent) =>
    intent.status === 'active' && ['all', 'new'].includes(intent.scope) &&
    Date.parse(intent.startsAt) <= Date.parse(intentsQuery.data?.now ?? '') &&
    Date.parse(intent.endsAt) > Date.parse(intentsQuery.data?.now ?? ''));
  const activeApplication = application && ['PENDING', 'APPROVED', 'JOINED'].includes(application.status);
  const canApply = group && self.data?.socialMode === 'I' && state === 'eligible' && !activeApplication;
  const facts: [IconName, string | null | undefined][] = group ? [
    ['map-pin', group.area],
    ['calendar', group.frequency && frequencyLabels[group.frequency]],
    ['users', '현재 ' + group.memberCount + '명 · ' + group.slots + '명 모집'],
    ['info', group.ageRange],
  ] : [];
  return <Screen back pageWidth={660} dock={canApply && !form ?
    <Button label="그룹 참여 신청" icon="arrow-right" onPress={() => setForm(true)} /> : undefined}>
    {!group && <Heading title="그룹 소개" />}
    {!validId ? <Empty title="그룹을 열 수 없어요" icon="users" /> :
      detail.isPending ? <Skeleton /> : detail.error ? <ErrorText error={detail.error} retry={() => void detail.refetch()} /> :
        <>
          {group ? <>
            <View style={styles.hero}>
              <ProgramPhoto activity={group.activityIds[0] ?? ''} artwork hero />
              <Row style={styles.wrap}>
                <Badge icon="users">{group.status === 'OPEN' ? '모집 중' : group.status === 'PAUSED' ? '모집 일시 중지' : '모집 종료'}</Badge>
                {mockMode && <T type="caption" color={colors.textSecondary}>가상 예시</T>}
              </Row>
              <Heading title={group.name} subtitle={group.description || undefined} />
              <T type="small">{group.activityLabels.join(' · ') || group.activityTitle || '함께 활동을 정하는 그룹'}</T>
              <View style={[styles.section, { borderColor: colors.border }]}>
                {facts.map(([icon, fact]) => fact ? <Row key={icon}><Icon name={icon} size={16} color={colors.textSecondary} />
                  <T type="small" style={styles.fact}>{fact}</T></Row> : null)}
              </View>
              {group.reasons.length > 0 && <T type="small">{group.reasons.join(' ')}</T>}
            </View>
            {state === 'eligible' && <View style={[styles.section, { borderColor: colors.border }]}>
              <ParticipantBoard scope="community" id={id} />
            </View>}
            <View style={[styles.section, { borderColor: colors.border }]}>
              <T type="h3" accessibilityRole="header">공개 활동 기록</T>
              <T type="small">{group.meetingCount ? '확인된 그룹 만남 ' + group.meetingCount + '회' : '공개된 만남 기록 없음'}</T>
              <CommunityActivity id={id} showComposition={false} />
            </View>
          </> : <Empty title={state === 'checking' ? '이동시간을 확인하고 있어요' :
            state === 'closed' ? '지금은 모집이 마감됐어요' : '지금은 참여할 수 없는 그룹이에요'} icon="users">
            {state === 'checking' ? <Button variant="secondary" label="이동시간 다시 확인" busy={refresh.isPending}
              onPress={() => refresh.mutate(body)} /> :
              !activeApplication && <NavRow href="/group-discovery" title="다른 그룹 살펴보기" icon="compass" />}
          </Empty>}
          {application && <Card><T type="h3">내 가입 신청</T><ApplicationStatus item={application} /></Card>}
          {group && self.data?.socialMode === 'E' && <NavRow push href="/settings?section=social"
            title="I 모드로 전환해 신청하기" subtitle="모드를 바꾼 뒤 이 화면에서 신청할 수 있어요." icon="repeat" />}
          {canApply && form && <Card>
              <T type="h3">그룹 참여 신청</T>
              {candidates.length > 0 && <>
                <T type="small">함께할 활동 의도 선택 (선택 사항)</T>
                <Row style={{ flexWrap: 'wrap' }}>{candidates.map((intent) => <Choice key={intent.id}
                  label={intent.title} active={intent.id === intentId} onPress={() => setIntentId(intent.id === intentId ? undefined : intent.id)} />)}</Row>
              </>}
              <Field label="함께하고 싶은 활동 (선택 사항)" value={message} maxLength={120} multiline autoFocus onChangeText={setMessage}
                placeholder="예를 들어 주말에 함께 카공하고 싶어요." />
              <T type="caption" color={colors.textSecondary}>연락처나 상세 주소는 입력할 수 없어요.</T>
              <Button label="가입 신청 보내기" icon="send" busy={apply.isPending} onPress={() =>
                apply.mutate({ ...body, intentId, message: message.trim() || undefined }, { onSuccess: () => { setForm(false); setMessage(''); } })} />
              <Button label="취소" variant="ghost" onPress={() => setForm(false)} />
            </Card>}
        </>}
    <ErrorText error={apply.error ?? refresh.error} />
  </Screen>;
}

const styles = StyleSheet.create({
  hero: { gap: 10 },
  wrap: { flexWrap: 'wrap' },
  section: { borderTopWidth: 1, paddingTop: 12, gap: 8 },
  fact: { flex: 1, minWidth: 0 },
});
