import * as Linking from 'expo-linking';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Share, StyleSheet, View, useWindowDimensions } from 'react-native';
import { distanceLabel, useActivityFacts, useActivityListContext } from '@/features/activity-connections/api';
import { ProgramReport } from '@/features/activity-connections/ProgramReport';
import { SocialPod } from '@/features/activity-connections/SocialPod';
import { ParticipantBoard } from '@/features/activity-connections/ParticipantBoard';
import { Avatar } from '@/components/photos';
import { Badge, Button, Card, Choice, Empty, ErrorText, Heading, Icon, NavRow, Row, Screen, Skeleton, T, useColors, type IconName } from '@/components/ui';
import { DiscoveryPreview } from '@/features/people-discovery/DiscoveryPreview';
import { peopleHref } from '@/features/people-discovery/api';
import { useFriendAction, useFriendGroup, useProgramGroup } from '@/features/friend-groups/api';
import { useApp, useData } from '@/lib/api';
import { observeProgramDetail } from '@/lib/product-observation';
import { useProgramCommand, useProgramDetails, useProgramSummary, useSavedPrograms, useSaveProgram, type ProgramCommand } from './api';
import { admissionLabel, formatLabel, memberLabel, money, paymentLabel, programId, sessionTime, type ProgramDetail as Detail } from './contract';
import { nextSessionMinutes } from './availability';
import { CommunityPreview } from './ExperienceConnections';
import { ProgramPhoto, programStatus } from './ProgramCard';
import { ProgramExchange } from './ProgramExchange';

export default function ProgramDetail() {
  const { id = '', source, friendRoom } = useLocalSearchParams<{ id?: string; source?: string; friendRoom?: string }>();
  const self = useData('self');
  const uid = useApp((state) => state.uid);
  const query = useProgramDetails(id);
  if (!query.data) return <Screen back pageWidth={700}>
    {programId.safeParse(id).success && query.isPending ? <Skeleton count={3} /> : query.error
      ? <ErrorText error={query.error} retry={() => void query.refetch()} />
      : <Empty title="공개되지 않은 프로그램이에요" icon="calendar"><NavRow href="/experiences" title="다른 체험 보기" icon="compass" /></Empty>}
  </Screen>;
  return <Details key={uid + ':' + id} program={query.data} active={self.data?.active === true} shared={source === 'share'} friendRoom={friendRoom} />;
}

function Details({ program, active, shared, friendRoom }: { program: Detail; active: boolean; shared: boolean; friendRoom?: string }) {
  const colors = useColors();
  const change = useProgramCommand();
  const mobile = useWindowDimensions().width < 700;
  const [cancel, setCancel] = useState(false);
  const [beforeChoice, setBeforeChoice] = useState(false);
  const [profileSettings, setProfileSettings] = useState(false);
  const [podOpen, setPodOpen] = useState(false);
  const [notice, setNotice] = useState('');
  const m = program.membership;
  const summary = useProgramSummary(program.id, true);
  const activity = useActivityFacts([program.id]).data?.[0];
  const local = useActivityListContext([program.id], []).data?.[0];
  const observed = useRef(false);
  const publicLink = !program.source && program.admission !== 'INVITE';
  const savedList = useSavedPrograms(active && publicLink);
  const save = useSaveProgram();
  const saved = savedList.data?.find(({ id }) => id === program.id);
  useEffect(() => {
    if (!publicLink || observed.current) return;
    observed.current = true;
    observeProgramDetail(program.id, shared);
  }, [program.id, publicLink, shared]);
  const action = (name: ProgramCommand, extra = {}) => {
    setNotice('');
    change.mutate({ action: name, body: { id: program.id, version: program.version, ...extra } }, {
      onSuccess: () => setNotice(name === 'before_choice' ? '내 선택을 저장했어요.' : '변경 내용을 저장했어요.'),
    });
  };
  const refundPending = m?.payment === 'REFUND_PENDING';
  const mayApply = program.available && !refundPending && (!m || ['CANCELLED', 'EXPIRED', 'WAITING_TERMS', 'REJECTED'].includes(m.state));
  const mayAccept = ['AFTER_TRIAL', 'INVITE'].includes(program.admission) && program.status === 'RECRUITING'
    && !refundPending && Boolean(m && (m.state === 'OFFERED' || m.state === 'WAITING_TERMS'));
  const enrollment = !active && program.available
    ? <Button label="로그인하고 신청하기" icon="arrow-right" onPress={() => router.push({ pathname: '/onboarding',
      params: { experience: program.id, source: shared ? 'share' : undefined } })} />
    : active && !program.source && program.admission !== 'INVITE' && mayApply
      ? <Button label={m?.state === 'WAITING_TERMS' ? '변경된 조건에 동의하고 신청' : program.format === 'TRIAL' ? '체험 신청하기' : '프로그램 신청하기'} icon="arrow-right"
        busy={change.isPending} onPress={() => action('apply')} />
      : mayAccept ? <Button label={program.admission === 'INVITE' ? '조건에 동의하고 초대 수락' : '조건에 동의하고 후속 반 참여'} icon="check-circle"
        busy={change.isPending} onPress={() => action('accept')} /> : undefined;

  const nextStart = program.nextStartsAt ?? program.startsAt;
  const current = program.sessions.find((slot) => !slot.ended && slot.checkInOpen);
  const dayPlan = m?.state === 'CONFIRMED' ? current : undefined;
  const latest = program.sessions.filter((slot) => slot.ended && slot.attendance === 'HOST').at(-1);
  const mayCheckIn = dayPlan && !dayPlan.attendance;
  const live = dayPlan?.started && dayPlan.attendance === 'HOST' ? dayPlan : undefined;
  const main = enrollment ?? (mayCheckIn ? <Button label="도착했어요" icon="map-pin" busy={change.isPending}
    onPress={() => change.mutate({ action: 'self_attendance', body: { id: dayPlan.id } })} />
    : live ? <Button label="지금 함께하는 사람 찾기" icon="search" onPress={() => router.push(sessionHref(live.id, 'live'))} />
    : latest ? <Button label="그때 만났던 사람 찾기" icon="search" onPress={() => router.push(sessionHref(latest.id, 'recall'))} />
    : active && m?.state === 'CONFIRMED' ? <Button label={podOpen ? '조 안내 접기' : '미리 인사 나누기'} icon="message-circle"
      onPress={() => setPodOpen(!podOpen)} /> : undefined);

  async function share() {
    const path = '/experiences/' + program.id + '?source=share';
    const url = globalThis.location?.origin ? new URL(path, globalThis.location.origin).href : undefined;
    try {
      if (url && globalThis.navigator?.clipboard) {
        await globalThis.navigator.clipboard.writeText(url);
        setNotice('프로그램 링크를 복사했어요.');
      } else if (url) setNotice(url);
      else {
        const origin = process.env.EXPO_PUBLIC_EXPERIENCE_WEB_ORIGIN;
        const link = origin?.startsWith('https://') ? new URL(path, origin).href : Linking.createURL(path);
        await Share.share({ message: program.title + '\n' + link });
      }
    } catch {
      setNotice(url ?? '프로그램 주소를 복사하지 못했어요.');
    }
  }

  const duration = nextSessionMinutes(program);
  const place = local?.km == null ? program.venue : program.venue + ' · ' + distanceLabel(local.km, local.mock);
  const facts: { label: string; text: string; icon: IconName }[] = [
    { label: '일정', text: nextStart ? sessionTime(nextStart) + (duration ? ' · ' + Math.round(duration) + '분' : '') : '일정 미정', icon: 'calendar' },
    { label: '장소', text: place, icon: 'map-pin' },
    { label: '참가비', text: [program.fixture ? '모의' : '', money(program.price), program.sessions.length > 1 ? '· ' + program.sessions.length + '회 일정' : ''].filter(Boolean).join(' '), icon: 'credit-card' },
    { label: '상태', text: m ? memberLabel[m.state] : programStatus(program), icon: 'info' },
  ];

  const dockAction = mobile && Boolean(enrollment || mayCheckIn || live || latest);
  return <Screen back pageWidth={750} dock={dockAction ? main : undefined}>
    <View style={styles.hero}>
      <ProgramPhoto activity={program.activity} fixture={program.fixture} hero />
      <Row style={styles.wrap}>
        <Badge icon="calendar">{formatLabel[program.format]}</Badge>
        {program.fixture && <T type="caption" color={colors.textSecondary}>가상 예시</T>}
        <T type="small" color={colors.textSecondary}>{program.region}</T>
      </Row>
      <T type="title" accessibilityRole="header">{program.title}</T>
      <T color={colors.textSecondary}>{program.description}</T>
      <View style={[styles.facts, { borderColor: colors.border }]}>
        {facts.map(({ label, text, icon }) => <Row key={label} style={styles.fact}>
          <Icon name={icon} size={16} color={colors.textSecondary} />
          <T type="small" color={colors.textSecondary} style={styles.factLabel}>{label}</T>
          <T type="small" style={styles.factValue}>{text}</T>
        </Row>)}
      </View>
      <T type="small" color={colors.textSecondary}>별도 비용 · {program.additionalCosts || '식비·음료·장비 등 별도 비용은 참가 안내 또는 운영자에게 확인해 주세요.'}</T>
      {!dockAction && main}
      {!enrollment && !m && !program.available && publicLink &&
        <NavRow href="/experiences" title="다른 프로그램 둘러보기" icon="compass" />}
      {active && !m && program.available && !program.source && !['AFTER_TRIAL', 'INVITE'].includes(program.admission) &&
        <NavRow href={{ pathname: '/joint-experience', params: { cohort: program.id } }}
          title="다른 사람에게 공동 참여 제안" icon="users" />}
      {publicLink && <Row style={[styles.wrap, styles.share]}>
        <Button label="프로그램 공유" icon="link" variant="ghost" compact onPress={() => void share()} />
        {active && savedList.data && <Button label={saved ? '저장 취소' : '활동 저장'} icon="bookmark" variant="ghost" compact busy={save.isPending}
          onPress={() => save.mutate({ id: program.id, action: saved ? 'remove' : 'save' })} />}
        {saved && <Choice label="새 기수 알림 받기" compact active={saved.notify} onPress={() => {
          if (!save.isPending) save.mutate({ id: program.id, action: 'save', notify: !saved.notify });
        }} />}
      </Row>}
    </View>
    {active && publicLink && <GroupParticipation program={program} room={friendRoom} mayApply={mayApply} />}
    <ProgramExchange id={program.id} />
    {Boolean(notice) && <T selectable accessibilityLiveRegion="polite">{notice}</T>}
    <ErrorText error={change.error ?? save.error ?? (active && publicLink ? savedList.error : undefined)} />
    {active && m?.state === 'CONFIRMED' && latest && !current && <Button label={podOpen ? '조 안내 접기' : '다음 일정 조 확인'}
      variant="secondary" compact onPress={() => setPodOpen(!podOpen)} />}
    {dayPlan && <Section>
      <Heading title="오늘 일정" />
      <T>{sessionTime(dayPlan.startsAt)} · {program.venue}</T>
      <T>{program.requirements}</T>
      {program.announcement ? <T>{program.announcement}</T> : null}
      {dayPlan.attendance === 'SELF' && <T>도착을 알렸어요. 운영자의 참석 확인을 기다리고 있어요.</T>}
      {dayPlan.attendance !== 'HOST' && <T type="small">운영자가 참석을 확인하면 지금 함께하는 사람을 찾을 수 있어요.</T>}
      <T type="small">늦거나 참석이 어려우면 운영 공지와 아래 참가 취소 조건을 확인해 주세요.</T>
      {!program.fixture && <Button label="지도에서 장소 보기" icon="map-pin" variant="secondary" compact
        onPress={() => void Linking.openURL('https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(program.region + ' ' + program.venue))
          .catch(() => setNotice('지도를 열지 못했어요. 위의 장소 이름을 확인해 주세요.'))} />}
      {active && <ProgramReport cohort={program.id} />}
    </Section>}
    {active && m?.state === 'CONFIRMED' && (podOpen || current) && <Section><SocialPod cohort={program.id} /></Section>}
    {m && <Section>
      <Heading title={memberLabel[m.state]} />
      {m.payment !== 'NONE' && <T>{program.fixture ? '모의 ' : ''}{paymentLabel[m.payment]}</T>}
      {refundPending && <T>환불 확인이 끝나면 다시 신청할 수 있어요.</T>}
      {m.state === 'APPROVAL_PENDING' && <T>운영자가 신청을 검토하고 있어요. 승인되면 다음 단계를 알려드려요.</T>}
      {['REJECTED', 'CANCELLED', 'EXPIRED'].includes(m.state) &&
        <NavRow href="/experiences" title="다른 프로그램 둘러보기" icon="compass" />}
      {m.state === 'PAYMENT_PENDING' && m.payment !== 'COLLECTED' &&
        <T>{program.paymentNotice} {m.holdUntil && '예약 기한 ' + sessionTime(m.holdUntil)}</T>}
      {m.dependency === false && <T>공동 참여 조건을 확인하고 있어요. 참여가 어려우면 다른 체험을 둘러볼 수 있어요.</T>}
      {m.state === 'CANCELLED' && m.payment !== 'REFUND_PENDING' && m.dependency !== null && program.kind === 'SEASON' &&
        <Button label="상대와 별개로 이 반에 신청" variant="secondary" busy={change.isPending} onPress={() => action('independent')} />}
      {m.state === 'CONFIRMED' && <>
        <Button label={profileSettings ? '프로필 공개 설정 접기' : '프로필 공개 설정'} variant="ghost" compact
          onPress={() => setProfileSettings(!profileSettings)} />
        {profileSettings && <>
        <T type="small">이 프로그램에서 닉네임, 사진과 소개를 다른 가입자에게 공개할 수 있어요.</T>
        <Button label={m.preview ? '내 프로필 공개 철회' : '이 프로그램에 내 프로필 공개'} variant="secondary"
          busy={change.isPending} onPress={() => action('preview', { enabled: !m.preview })} />
        {m.preview && <DiscoveryPreview id={program.id} scope="program" open={program.available} />}
        </>}
      </>}
      {!['CANCELLED', 'EXPIRED', 'REJECTED'].includes(m.state) && (cancel ? <>
        <T>취소하면 자리를 반납합니다. 결제 확인된 금액은 환불 확인 대기로 바뀝니다.</T>
        <Button label="참가 취소 확정" variant="danger" busy={change.isPending}
          onPress={() => { action('cancel'); setCancel(false); }} />
        <Button label="신청 유지" variant="ghost" onPress={() => setCancel(false)} />
      </> : <Button label="참가 취소" variant="ghost" onPress={() => setCancel(true)} />)}
    </Section>}
    <Section>
      <ParticipantBoard scope="program" id={program.id} active={active} available={mayApply} />
      {summary.data && <>
        <T type="h3" accessibilityRole="header">참가 현황</T>
        <T type="h3">최근 30일 실제 활동 {summary.data.active30}명</T>
        <T>이번 기수 참가 확정 {summary.data.confirmed}명</T>
        <T type="caption" color={colors.textSecondary}>활동 회원은 최근 30일간 운영자가 참석을 확인한 현재 등록 회원이에요.</T>
        <T type="small" color={colors.textSecondary}>현재 등록 {summary.data.currentMembers}명 · 미확정 신청 {summary.data.applicants}명</T>
        <T type="small" color={colors.textSecondary}>진행자가 참석을 확인한 사람 {summary.data.attended}명 · 실제 참석 {summary.data.attendedBookings}건 / 유효 확정 예약 {summary.data.endedBookings}건</T>
      </>}
    </Section>
    <Section>
      <CommunityPreview cohort={program.id} />
      {active && !dayPlan && (program.available || m?.state === 'CONFIRMED') && <ProgramReport cohort={program.id} />}
      <Heading title="일정과 장소" />
      {program.sessions.length > 1 && <>
        <T>등록 일정 {program.sessions.length}회{activity?.repeat ? ' · 같은 기수에 두 번 이상 참석 ' + activity.repeat + '명' : ''}</T>
        {activity?.nextConfirmed != null && <T type="small">다음 일정의 참가 확정 명단 {activity.nextConfirmed}명</T>}
      </>}
      <T>{program.venue}</T>
      <T color={colors.textSecondary}>강사 {program.instructor} · 진행 {program.host}</T>
      {program.sessions.map((slot) => <View key={slot.id} style={[styles.session, { borderColor: colors.border }]}>
        <T type="h3">{sessionTime(slot.startsAt)}</T>
        <T>{slot.agenda} · {Math.round((Date.parse(slot.endsAt) - Date.parse(slot.startsAt)) / 60000)}분</T>
        {slot.attendance && <Badge tone="success">{slot.attendance === 'HOST' ? '진행자 참석 확인' : '내가 요청한 참석'}</Badge>}
        {m?.state === 'CONFIRMED' && !slot.attendance && slot.checkInOpen && slot.id !== current?.id &&
          <Button label="도착했어요" variant="secondary" busy={change.isPending}
            onPress={() => change.mutate({ action: 'self_attendance', body: { id: slot.id } })} />}
        {slot.attendance === 'HOST' && slot.ended && <NavRow href={sessionHref(slot.id)}
          title="이 회차 마무리" icon="edit-3" />}
      </View>)}
    </Section>
    {(Boolean(!dayPlan && program.announcement) || Boolean(program.partnerIntroduction)) && <Section>
      {Boolean(!dayPlan && program.announcement) && <><T type="h3">운영자 공지</T><T>{program.announcement}</T></>}
      {Boolean(program.partnerIntroduction) && <><T type="h3">{program.partnerName ?? '프로그램 운영자'}</T><T>{program.partnerIntroduction}</T></>}
    </Section>}
    <Section>
      <Heading title="참가 안내" />
      <T>{admissionLabel[program.admission]}{program.partnerName ? ' · ' + program.partnerName : ''}</T>
      <T>난이도 {program.difficulty} · 최소 {program.minimum}명 · 정원 {program.capacity}명</T>
      <T type="h3">참여 조건과 준비물</T>
      <T>{program.requirements}</T>
      <T type="h3">취소와 환불</T><T>{program.policy}</T>
      <T type="h3">안전 안내</T><T>{program.safety}</T>
      {active && <NavRow href="/settings" title="신고·차단과 안전 설정" icon="shield" />}
    </Section>
    {active && m?.state === 'CONFIRMED' && m.preview && program.people.length > 0 && <Section>
      <Row><Choice label={beforeChoice ? '사전 선택 접기' : '참가자 간 사전 선택'} active={beforeChoice}
        icon={beforeChoice ? 'chevron-up' : 'chevron-down'} onPress={() => setBeforeChoice(!beforeChoice)} /></Row>
      {beforeChoice && program.people.map((person) => <View key={person.id} style={{ gap: 7 }}>
          <Row><Avatar path={person.photo} name={person.nickname} size={46} />
            <View style={{ flex: 1 }}><T type="h3">{person.nickname}</T>{Boolean(person.bio) && <T>{person.bio}</T>}</View>
          </Row>
          {person.mutual && <Badge tone="success">서로 함께하고 싶어요</Badge>}
          {m?.state === 'CONFIRMED' && m.preview && program.kind === 'TRIAL' && program.status === 'RECRUITING' &&
            <Button label={person.nickname + (person.selected ? ' 선택 취소' : ' 함께하고 싶어요')}
              variant="secondary" busy={change.isPending} onPress={() => action('before_choice', { peer: person.id, enabled: !person.selected })} />}
          <NavRow href={peopleHref('program', program.id, person.id)} title={person.nickname + '님과 알아가기'} icon="users" />
          {person.mutual && m?.preview && <T>이 체험은 각자 신청할 수 있어요. 두 사람의 참가가 각각 확정되면 같은 체험에 참여해요.</T>}
      </View>)}
    </Section>}
  </Screen>;
}

function GroupParticipation({ program, room, mayApply }: { program: Detail; room?: string; mayApply: boolean }) {
  const group = useFriendGroup();
  const read = useProgramGroup(program.id, true);
  const write = useFriendAction();
  const groupRoom = group.error ? null : group.data?.room;
  if (!groupRoom || read.error || !read.data) return null;
  const connection = read.data.find((item) => item.room === groupRoom);
  if (!connection && !program.available) return null;
  return <Card>
    <Heading title="친구 그룹과 함께하기" subtitle="참가 신청, 동의, 수납과 환불은 개인별로 진행돼요." />
    {connection ? <>
      <T type="small">내 그룹의 참가 확정 {connection.confirmed}명</T>
      {connection.selected && <Badge tone="success">내 그룹에서 함께 참여 선택</Badge>}
      {mayApply && <Button label={connection.selected ? '그룹 참여 표시 취소' : '그룹에서 함께 참여 선택'}
        variant={room === groupRoom && !connection.selected ? 'primary' : 'secondary'} busy={write.isPending}
        onPress={() => write.mutate({ rpc: 'friend_program', action: connection.selected ? 'unselect' : 'select',
          body: { room: groupRoom, id: program.id } })} />}
    </> : <Button label="내 그룹에 프로그램 공유" variant="secondary" busy={write.isPending} onPress={() => write.mutate({
      rpc: 'friend_program', action: 'share', body: { room: groupRoom, id: program.id },
    })} />}
    <ErrorText error={write.error} />
    <NavRow href="/my-group" title="내 그룹 보기" icon="users" />
  </Card>;
}

function sessionHref(id: string, mode?: 'live' | 'recall') {
  return { pathname: '/experience-session/[id]' as const, params: { id, mode } };
}

function Section({ children }: { children: ReactNode }) {
  const colors = useColors();
  return <View style={[styles.section, { borderColor: colors.border }]}>{children}</View>;
}

const styles = StyleSheet.create({
  hero: { gap: 10 },
  wrap: { flexWrap: 'wrap' },
  facts: { paddingVertical: 10, borderTopWidth: 1, borderBottomWidth: 1, gap: 7 },
  fact: { alignItems: 'flex-start' },
  factLabel: { width: 48 },
  factValue: { flex: 1, minWidth: 0, fontWeight: '700' },
  share: { alignSelf: 'flex-start' },
  section: { borderTopWidth: 1, paddingTop: 16, gap: 10 },
  session: { borderTopWidth: 1, paddingTop: 10, gap: 6 },
});
