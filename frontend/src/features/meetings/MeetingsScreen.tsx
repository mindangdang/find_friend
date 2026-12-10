import type { Href } from 'expo-router';
import { Card, Empty, ErrorText, Heading, NavRow, Screen, Skeleton, T } from '@/components/ui';
import { useMyPrograms } from '@/features/experience-programs/api';
import { experienceHref, memberLabel, paymentLabel, sessionTime } from '@/features/experience-programs/contract';
import { useFriendGroup, useGroupActivities } from '@/features/friend-groups/api';
import { useJointRequests } from '@/features/joint-experiences/api';
import { invitationLabels, lightningLabels, useLightningList } from '@/features/lightning-meetings/api';
import { activityLabels } from '@/features/meeting-intents/api';
import { statusLabels, useProposals } from '@/features/meeting-proposals/api';
import { useApp, useData } from '@/lib/api';
import { mockMode } from '@/lib/config';
import { depositLabels, meetingLabels } from '@/lib/format';
import { paymentStateLabel } from '@/lib/pilot-payment';
import { useMyActivityFacts } from './my-activities-api';
import { meetingActions } from './state';

const sections = [
  ['action', '응답 필요'], ['pending', '진행 중'], ['upcoming', '참가 예정'], ['history', '지난 활동'],
] as const;
type Section = (typeof sections)[number][0];
type Entry = {
  key: string; title: string; category: string; label: string; time?: string | null;
  section: Section; href?: Href; payment?: string; joint?: boolean;
};

const groupHref = (id: string) => ({ pathname: '/group-activity/[id]' as const, params: { id } });
const proposalHref = (id: string) => ({ pathname: '/meeting-proposal/[id]' as const, params: { id } });
const jointHref = { pathname: '/social', params: { section: 'requests', request: 'joint' } } as const;
const jointStatus = {
  PENDING: '공동 참여 응답 대기', ACCEPTED: '개별 참가 조건 확인 중', CONFIRMED: '공동 참여 확정',
  DECLINED: '공동 참여 거절', WITHDRAWN: '공동 참여 철회', UNAVAILABLE: '공동 참여 종료',
} as const;
const attendance = (attended: boolean) => attended ? '참가 완료' : '종료 · 참석 기록 없음';
const legacyAttendance = (state?: string) => state === 'NO_SHOW' ? '미참석'
  : state === 'REVIEW' ? '참석 검토 중' : attendance(state === 'CHECKED_IN');
const ownPayment = (state: string | null) => state && Object.hasOwn(paymentStateLabel, state)
  ? (mockMode ? '모의 ' : '') + paymentStateLabel[state as keyof typeof paymentStateLabel] : undefined;

export function MeetingsScreen({ history = false }: { history?: boolean }) {
  const uid = useApp((state) => state.uid);
  const self = useData('self');
  const regular = useData('meetings', {}, true, 15000);
  const lightning = useLightningList(uid ?? undefined);
  const proposals = useProposals();
  const programs = useMyPrograms();
  const joint = useJointRequests();
  const facts = useMyActivityFacts();
  const group = useFriendGroup();
  const room = group.data?.state === 'ACTIVE' && !group.data.introRequired ? group.data.room ?? '' : '';
  const activities = useGroupActivities(room);
  const now = self.data?.now ?? '';
  const queries = [self, regular, lightning, proposals, programs, joint, facts, group, activities];
  const error = queries.find((query) => query.error)?.error;
  const pending = queries.some((query) => query.isLoading);
  const entries: Entry[] = [];

  for (const item of regular.data ?? []) {
    const { me, checkin, canDeposit } = meetingActions(item, uid);
    const ended = Boolean(item.closedAt) || ['CLOSED', 'CANCELLED'].includes(item.status);
    if (!me && item.proposer !== uid && !item.candidates.some((candidate) => candidate.voted) && (ended || item.status !== 'VOTING' && !canDeposit)) continue;
    const cancelled = item.status === 'CANCELLED' || me?.state === 'CANCELLED';
    const actionable = checkin && item.canCheckIn || canDeposit || item.status === 'VOTING' && !item.candidates.some((candidate) => candidate.voted);
    entries.push({ key: 'legacy:' + item.id, title: item.title, category: '그룹 약속',
      section: ended || cancelled ? 'history' : actionable ? 'action' : item.status === 'VOTING' || item.status === 'FUNDING' ? 'pending' : 'upcoming',
      label: cancelled ? '취소' : ended ? legacyAttendance(me?.state) : checkin && item.canCheckIn ? 'GPS 체크인 가능' : meetingLabels[item.status],
      time: item.startsAt, payment: item.myDeposit ? depositLabels[item.myDeposit] : undefined,
      href: checkin && item.canCheckIn ? { pathname: '/checkin', params: { id: item.id, from: 'meetings' } }
        : { pathname: '/meeting/[id]', params: { id: item.id } } });
  }

  for (const item of facts.data?.legacy ?? []) {
    if (entries.some((entry) => entry.key === 'legacy:' + item.id)) continue;
    const cancelled = item.status === 'CANCELLED' || item.state === 'CANCELLED';
    entries.push({ key: 'legacy:' + item.id, title: item.title, category: '그룹 약속',
      section: item.ended || cancelled ? 'history' : 'pending', time: item.startsAt,
      label: cancelled ? '취소' : item.ended ? legacyAttendance(item.state) : meetingLabels[item.status],
      payment: item.deposit ? depositLabels[item.deposit] : undefined, href: item.deposit ? '/settings?section=deposits' : undefined });
  }

  for (const item of facts.data?.appointments ?? []) {
    const ended = ['COMPLETED', 'CANCELLED', 'EXPIRED', 'INVALIDATED'].includes(item.status) || item.state === 'WITHDRAWN';
    const direct = item.kind === 'direct';
    const actionable = item.canCheckIn || item.canDeposit || (direct && item.status === 'PROPOSED' && item.state === 'INVITED');
    const label = item.state === 'WITHDRAWN' ? '참가 철회' : item.status === 'COMPLETED' ? attendance(item.attended)
      : item.canCheckIn ? 'GPS 체크인 가능' : item.canDeposit ? '보증금 예치 필요' : statusLabels[item.status];
    entries.push({ key: (direct ? 'proposal:' : 'group:') + item.id,
      title: item.title, category: direct ? '만남 제안' : '그룹 약속', time: item.startsAt, label,
      section: ended ? 'history' : actionable ? 'action'
        : item.status === 'CONFIRMED' && item.state === 'JOINED' ? 'upcoming' : 'pending',
      payment: ownPayment(item.deposit), href: direct ? proposalHref(item.id) : room || item.deposit ? groupHref(item.id) : undefined });
  }

  for (const item of activities.data ?? []) {
    if (item.commitmentStarted || entries.some((entry) => entry.key === 'group:' + item.id)) continue;
    const time = item.chosen === null ? item.options[0] : item.options[item.chosen - 1];
    const expired = item.state === 'VOTING' && now && item.options.every((option) => Date.parse(option) <= Date.parse(now));
    const ended = item.state === 'CANCELLED' || expired || item.state === 'CONFIRMED' &&
      Boolean(now && time && Date.parse(now) >= Date.parse(time) + item.minutes * 60_000);
    if (ended && !item.mine && !item.confirmed && !item.choices.length) continue;
    entries.push({ key: 'group:' + item.id, title: item.title, category: '그룹 활동', time, href: groupHref(item.id),
      section: ended ? 'history' : item.state === 'VOTING' ? item.choices.length ? 'pending' : 'action' : item.confirmed ? 'upcoming' : 'action',
      label: item.state === 'CANCELLED' ? '취소' : expired ? '투표 만료' : ended ? item.attendance === 'SELF' ? '참석 확인 중' : item.attendance === 'ABSENT' ? '미참석' : item.attendance === 'DISPUTED' ? '참석 검토 중' : attendance(item.attendance === 'PEER')
        : item.state === 'VOTING' ? '일정 투표' : item.confirmed ? '참가 확정' : '참가 확인 필요' });
  }

  for (const item of proposals.data ?? []) {
    if (facts.data?.appointments.some((entry) => entry.proposal === item.id)) continue;
    const ended = ['COMPLETED', 'CANCELLED', 'EXPIRED', 'INVALIDATED'].includes(item.status) || item.myStatus === 'WITHDRAWN';
    entries.push({ key: 'proposal:' + item.id, title: item.activityLabel, category: '만남 제안', time: item.startsAt,
      section: ended ? 'history' : item.canCheckIn || item.myStatus === 'INVITED' || item.status === 'CONSENT_PENDING' && !item.myConsent
        ? 'action' : item.status === 'CONFIRMED' ? 'upcoming' : 'pending',
      label: item.myStatus === 'WITHDRAWN' ? '참가 철회' : item.status === 'COMPLETED' ? attendance(item.checkedIn) : statusLabels[item.status],
      payment: ownPayment(item.myDeposit), href: proposalHref(item.id) });
  }

  for (const item of lightning.data ?? []) {
    const responseEnded = item.myStatus === 'EXPIRED' || item.myStatus === 'DECLINED' || item.myStatus === 'WITHDRAWN';
    const elapsed = item.status === 'CONFIRMED' && Date.parse(item.startsAt) + 7 * 86_400_000 <= Date.parse(item.now);
    const ended = responseEnded || elapsed || ['COMPLETED', 'CANCELLED', 'EXPIRED'].includes(item.status);
    entries.push({ key: 'lightning:' + item.id, title: activityLabels[item.activity], category: '번개약속', time: item.startsAt,
      section: ended ? 'history' : item.status === 'CONFIRMED' ? 'upcoming' : item.myStatus === 'INVITED' ? 'action' : 'pending',
      label: responseEnded ? invitationLabels[item.myStatus!] : item.status === 'COMPLETED' || elapsed
        ? attendance(item.status === 'COMPLETED' && item.affirmed) : lightningLabels[item.status],
      href: { pathname: '/lightning/[id]', params: { id: item.id } } });
  }

  for (const item of programs.data ?? []) {
    const fact = facts.data?.programs.find((entry) => entry.id === item.id);
    const ended = Boolean(fact?.ended) || item.status === 'COMPLETED';
    const appClosed = ['CANCELLED', 'EXPIRED', 'REJECTED'].includes(item.membershipState);
    const requests = joint.data?.filter((request) => request.cohort === item.id);
    const link = requests?.find((request) => ['PENDING', 'ACCEPTED', 'CONFIRMED'].includes(request.state)) ?? requests?.[0];
    const action = item.membershipState === 'OFFERED' || item.membershipState === 'WAITING_TERMS' || link?.incoming && link.state === 'PENDING';
    entries.push({ key: 'program:' + item.id, title: item.title, category: '프로그램', time: item.nextStartsAt ?? item.startsAt,
      section: ended || item.status === 'CANCELLED' || appClosed ? 'history' : action ? 'action' : item.membershipState === 'CONFIRMED' ? 'upcoming' : 'pending',
      label: item.status === 'CANCELLED' ? '운영 취소' : appClosed ? memberLabel[item.membershipState]
        : ended ? (fact ? attendance(fact.attended) : '종료') : memberLabel[item.membershipState],
      href: experienceHref(item.id), joint: Boolean(link),
      payment: fact && fact.payment !== 'NONE' ? paymentLabel[fact.payment] : undefined });
  }

  for (const item of joint.data ?? []) {
    const active = ['PENDING', 'ACCEPTED', 'CONFIRMED'].includes(item.state);
    if (entries.some((entry) => entry.key === 'program:' + item.cohort)) continue;
    const ended = !active || item.state === 'CONFIRMED' && Boolean(item.startsAt && now && Date.parse(item.startsAt) < Date.parse(now));
    entries.push({ key: 'joint:' + item.id, title: item.title, category: '공동 참여', time: item.startsAt,
      section: ended ? 'history' : item.state === 'CONFIRMED' ? 'upcoming' : item.incoming && item.state === 'PENDING' ? 'action' : 'pending',
      label: ended && item.state === 'CONFIRMED' ? '공동 참여 일정 경과' : jointStatus[item.state], href: jointHref });
  }

  const selected = entries.filter((entry) => (entry.section === 'history') === history);
  const ordered = selected.sort((a, b) => {
    const left = a.time ? Date.parse(a.time) : Infinity;
    const right = b.time ? Date.parse(b.time) : Infinity;
    return (history ? right - left : left - right) || a.key.localeCompare(b.key);
  });
  return <Screen back pageWidth={720}>
    <Heading title={history ? '활동 이력' : '신청 상황'} />
    {pending && !ordered.length && <Skeleton count={2} />}
    {error && <ErrorText error={error} retry={() => { for (const query of queries) if (query.error) void query.refetch(); }} />}
    {sections.map(([section, title]) => {
      const rows = ordered.filter((item) => item.section === section);
      return rows.length > 0 && <Card key={section}>
        <Heading title={title} />
        {rows.map((item) => <EntryRow key={item.key} item={item} />)}
      </Card>;
    })}
    {!pending && !error && !ordered.length && <Empty icon="calendar" title={history ? '아직 지난 활동이 없어요' : '진행 중인 신청이 없어요'}>
      <NavRow href="/activities" title="활동 둘러보기" icon="compass" push />
    </Empty>}
  </Screen>;
}

function EntryRow({ item }: { item: Entry }) {
  const subtitle = [item.category, item.label, item.time ? sessionTime(item.time) : '일정 미정', item.payment].filter(Boolean).join(' · ');
  return <>
    {item.href ? <NavRow href={item.href} title={item.title} subtitle={subtitle} icon="calendar" push />
      : <><T type="h3">{item.title}</T><T type="small">{subtitle}</T></>}
    {item.joint && <NavRow href={jointHref} title="연결된 공동 참여 요청" icon="users" push />}
  </>;
}
