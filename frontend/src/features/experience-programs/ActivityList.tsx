import { Link, type Href } from 'expo-router';
import { useEffect, useState } from 'react';
import { AccessibilityInfo, Animated, Platform, Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';
import { ErrorText, Icon, Row, T, useColors, type IconName } from '@/components/ui';
import { distanceLabel, useActivityListContext, type ActivityFacts, type ActivityScope } from '@/features/activity-connections/api';
import { ParticipantBoard } from '@/features/activity-connections/ParticipantBoard';
import type { RecruitmentCard } from '@/features/recruitment/contract';
import { useApp } from '@/lib/api';
import { mockMode } from '@/lib/config';
import { ProgramPhoto, programStatus } from './ProgramCard';
import { nextSessionMinutes } from './availability';
import { experienceHref, formatLabel, money, sessionTime, type Program } from './contract';

type Entry = {
  id: string; scope: ActivityScope | 'group'; title: string; kind: string; icon: IconName; activity: string;
  region: string | null; price?: number; fixture?: boolean; status?: string; timing?: string; href: Href; available: boolean; count?: string; priceLabel?: string;
};

type GroupSearchCard = { id: string; title: string; time?: string; price?: string; status: string };

export function ActivityList({ programs = [], groups = [], facts, active, detailFirst = false, order, groupActivities = [] }: {
  programs?: Program[]; groups?: RecruitmentCard[]; facts?: ReadonlyMap<string, ActivityFacts>; active: boolean;
  detailFirst?: boolean; order?: string[]; groupActivities?: GroupSearchCard[];
}) {
  const width = useWindowDimensions().width;
  const uid = useApp((state) => state.uid);
  const context = useActivityListContext(programs.map(({ id }) => id), groups.map(({ id }) => id));
  const byId = new Map(context.data?.map((item) => [item.scope + ':' + item.id, item]));
  const entries: Entry[] = [
    ...programs.map((program): Entry => {
      const record = facts?.get(program.id);
      const local = byId.get('program:' + program.id);
      const duration = nextSessionMinutes(program);
      return {
        id: program.id, scope: 'program', title: program.title, kind: [formatLabel[program.format], program.sessionCount && program.sessionCount > 1 ? program.sessionCount + '회' : '',
          program.beginner ? '입문' : ''].filter(Boolean).join(' · '),
        timing: program.nextStartsAt ? sessionTime(program.nextStartsAt) + (duration ? ' · ' + Math.round(duration) + '분' : '') : undefined,
        icon: ['EXISTING', 'NEW_COHORT', 'FOLLOWUP'].includes(program.format) ? 'repeat' : 'calendar',
        activity: program.activity, fixture: program.fixture, price: program.price, available: program.available,
        region: [program.region, local?.km == null ? '' : distanceLabel(local.km, local.mock)].filter(Boolean).join(' · '),
        status: program.available ? undefined : programStatus(program), href: experienceHref(program.id),
        count: record && (record.active30 > 0 || !record.confirmed ? '활동 회원 ' + record.active30 + '명' : '참가 확정 ' + record.confirmed + '명'),
      };
    }),
    ...groups.map((group): Entry => {
      const local = byId.get('community:' + group.id);
      const recurring = group.frequency === 'weekly' || group.frequency === 'several_weekly';
      return {
        id: group.id, scope: 'community', title: group.name, kind: recurring ? '정기 모임' : '동네 모임',
        icon: recurring ? 'repeat' : 'users', activity: group.activityIds[0] ?? '', region: group.area, available: group.status === 'OPEN', fixture: mockMode,
        status: group.status === 'PAUSED' ? '모집 일시 중지' : group.status === 'CLOSED' ? '모집 종료' : undefined,
        href: { pathname: '/group-recruitment/[id]', params: { id: group.id } },
        count: local?.active30 == null ? undefined : '활동 회원 ' + local.active30 + '명',
      };
    }),
    ...groupActivities.map((group): Entry => ({
      id: group.id, scope: 'group', title: group.title, kind: '소규모 · 친구 그룹', icon: 'users', activity: '',
      region: null, timing: group.time, priceLabel: group.price, available: false, status: group.status,
      href: { pathname: '/group-activity/[id]', params: { id: group.id } },
    })),
  ];
  const keyed = new Map(entries.map((entry) => [entry.scope + ':' + entry.id, entry]));
  const ordered = order ? order.flatMap((key) => keyed.get(key) ?? []) : entries;
  return <>
    <View style={[styles.list, width >= 700 && styles.columns]}>
      {ordered.map((entry) => <ActivityCard key={uid + ':' + entry.scope + ':' + entry.id} entry={entry}
        active={active} detailFirst={detailFirst} sideBySide={width >= 700} />)}
    </View>
    <ErrorText error={context.error} retry={() => void context.refetch()} />
  </>;
}

function ActivityCard({ entry, active, sideBySide, detailFirst }: { entry: Entry; active: boolean; sideBySide: boolean; detailFirst: boolean }) {
  const colors = useColors();
  const [expanded, setExpanded] = useState(false);
  const [fade] = useState(() => new Animated.Value(1));
  useEffect(() => {
    if (!expanded) return;
    let mounted = true;
    const show = (reduce: boolean) => {
      if (!mounted || reduce) return;
      fade.setValue(0);
      Animated.timing(fade, { toValue: 1, duration: 140, useNativeDriver: Platform.OS !== 'web' }).start();
    };
    if (Platform.OS === 'web') show(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false);
    else void AccessibilityInfo.isReduceMotionEnabled().then(show).catch(() => undefined);
    return () => { mounted = false; fade.stopAnimation(); fade.setValue(1); };
  }, [expanded, fade]);

  const price = entry.priceLabel ?? (entry.price === undefined ? undefined : money(entry.price));
  const summary = <>
      <Row style={styles.kind}>
        <Icon name={entry.icon} size={15} color={colors.textSecondary} />
        <T type="small" style={styles.strong}>{entry.kind}</T>
        {Boolean(entry.fixture || entry.status) && <T type="caption" color={colors.textSecondary}>
          {[entry.fixture ? '가상 예시' : undefined, entry.status].filter(Boolean).join(' · ')}
        </T>}
      </Row>
      {entry.scope !== 'group' && <ProgramPhoto activity={entry.activity} fixture={entry.fixture} artwork={entry.scope === 'community'} />}
      <Row style={styles.title}>
        <T type="h3" style={styles.titleText}>{entry.title}</T>
        <Icon name={detailFirst ? 'arrow-right' : expanded ? 'chevron-up' : 'chevron-down'} size={19} color={colors.textSecondary} />
      </Row>
      {entry.timing ? <T type="small" color={colors.textSecondary}>{entry.timing}</T> : null}
      <Row style={styles.facts}>
        <T type="small" color={colors.textSecondary} style={styles.titleText}>{[entry.region, entry.count].filter(Boolean).join(' · ')}</T>
        {Boolean(price) && <T type="small" style={styles.strong}>{price}</T>}
      </Row>

  </>;
  const hint = [entry.kind, entry.region, entry.timing, entry.count, price].filter(Boolean).join(', ');
  const main = ({ pressed }: { pressed: boolean }) => [styles.main, pressed && { backgroundColor: colors.surfaceSubtle }];
  return <View style={[styles.card, sideBySide && styles.column, { borderColor: colors.border, backgroundColor: colors.surface }]}>
    {detailFirst ? <Link href={entry.href} push asChild>
      <Pressable accessibilityLabel={entry.title + ' 자세히 보기'} accessibilityHint={hint} style={main}>{summary}</Pressable>
    </Link> : <Pressable accessibilityRole="button" accessibilityLabel={entry.title} aria-expanded={expanded}
      accessibilityHint={hint + ', 참가자 정보판 펼치기 또는 접기'} onPress={() => setExpanded(!expanded)} style={main}>{summary}</Pressable>}
    {detailFirst && entry.scope !== 'group' && <Pressable accessibilityRole="button" aria-expanded={expanded}
      accessibilityLabel={entry.title + ' 참가자 정보판'} onPress={() => setExpanded(!expanded)}>{({ pressed }) =>
      <Row style={[styles.details, pressed && { backgroundColor: colors.surfaceSubtle }]}>
        <T type="small" style={styles.strong}>{expanded ? '참가자 정보판 닫기' : '참가자 정보판'}</T>
        <Icon name={expanded ? 'chevron-up' : 'chevron-down'} size={16} />
      </Row>}
    </Pressable>}
    {expanded && entry.scope !== 'group' && <Animated.View style={[styles.panel, { borderColor: colors.border, opacity: fade }]}>
      <ParticipantBoard inline scope={entry.scope} id={entry.id} active={active} available={entry.available} />
    </Animated.View>}
    {!detailFirst && <Link href={entry.href} push asChild><Pressable accessibilityLabel={entry.title + ' 자세히 보기'}>{({ pressed }) =>
      <Row style={[styles.details, pressed && { backgroundColor: colors.surfaceSubtle }]}>
        <T type="small" style={styles.strong}>자세히 보기</T><Icon name="arrow-right" size={16} />
      </Row>}
    </Pressable></Link>}
  </View>;
}

const styles = StyleSheet.create({
  list: { gap: 14 },
  columns: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start' },
  card: { borderRadius: 16, borderWidth: 1, minWidth: 0 },
  column: { flexBasis: '48%', flexGrow: 1, maxWidth: '50%' },
  main: { gap: 8, padding: 12, borderRadius: 16 },
  kind: { gap: 6, flexWrap: 'wrap' },
  strong: { fontWeight: '700' },
  title: { gap: 5, alignItems: 'center' },
  titleText: { flex: 1, minWidth: 0 },
  facts: { alignItems: 'center', gap: 8 },
  panel: { borderTopWidth: 1, padding: 12, gap: 10 },
  details: { minHeight: 48, alignSelf: 'flex-end', flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12 },
});
