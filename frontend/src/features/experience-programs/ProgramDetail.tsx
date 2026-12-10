import * as Linking from 'expo-linking';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Share, StyleSheet, View, useWindowDimensions } from 'react-native';
import { distanceLabel, useActivityFacts, useActivityListContext } from '@/features/activity-connections/api';
import { ProgramReport } from '@/features/activity-connections/ProgramReport';
import { SocialPod } from '@/features/activity-connections/SocialPod';
import { Badge, Button, Choice, Empty, ErrorText, Heading, Icon, NavRow, Row, Screen, Skeleton, T, useColors, type IconName } from '@/components/ui';
import { useApp, useData } from '@/lib/api';
import { observeProgramDetail } from '@/lib/product-observation';
import { useProgramCommand, useProgramDetails, useProgramSummary, useSavedPrograms, useSaveProgram, type ProgramCommand } from './api';
import { admissionLabel, formatLabel, memberLabel, money, programId, sessionTime, type ProgramDetail as Detail } from './contract';
import { nextSessionMinutes } from './availability';
import { ProgramPhoto, programStatus } from './ProgramCard';
import { ProgramExchange } from './ProgramExchange';
import { BeforeParticipation, MembershipPanel, ParticipationSummary, ProgramSchedule, Section, sessionHref } from './ProgramDetailSections';
import { GroupParticipation } from './ProgramGroupParticipation';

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

    {m && <MembershipPanel program={program} membership={m} refundPending={refundPending} busy={change.isPending} action={action} />}
    <ParticipationSummary id={program.id} active={active} mayApply={mayApply} summary={summary.data} />
    <ProgramSchedule program={program} active={active} dayPlan={dayPlan} current={current} activity={activity} change={change} />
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
    {active && m?.state === 'CONFIRMED' && m.preview && program.people.length > 0 &&
      <BeforeParticipation program={program} busy={change.isPending} action={action} />}
  </Screen>;
}

const styles = StyleSheet.create({
  hero: { gap: 10 },
  wrap: { flexWrap: 'wrap' },
  facts: { paddingVertical: 10, borderTopWidth: 1, borderBottomWidth: 1, gap: 7 },
  fact: { alignItems: 'flex-start' },
  factLabel: { width: 48 },
  factValue: { flex: 1, minWidth: 0, fontWeight: '700' },
  share: { alignSelf: 'flex-start' },
});
