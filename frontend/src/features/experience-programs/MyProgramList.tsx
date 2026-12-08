import { useState } from 'react';
import { View } from 'react-native';
import { Button, Empty, ErrorText, NavRow, Skeleton, T, useColors } from '@/components/ui';
import { useMyPrograms } from './api';
import { experienceHref, memberLabel, sessionTime, type Program } from './contract';

const sections = [
  ['action', '응답이 필요한 프로그램'],
  ['pending', '신청 진행 중'],
  ['upcoming', '참가 예정'],
  ['regular', '다음 정기 일정'],
  ['past', '지난 프로그램'],
] as const;

type Section = (typeof sections)[number][0];
type Entry = Program & { membershipState: keyof typeof memberLabel };

function sectionFor(program: Entry): Section {
  if (['COMPLETED', 'CANCELLED'].includes(program.status) || ['CANCELLED', 'EXPIRED', 'REJECTED'].includes(program.membershipState)) return 'past';
  if (program.membershipState === 'WAITING_TERMS' || program.membershipState === 'OFFERED') return 'action';
  if (program.membershipState !== 'CONFIRMED') return 'pending';
  return program.format === 'EXISTING' || program.format === 'NEW_COHORT' || program.format === 'FOLLOWUP' ? 'regular' : 'upcoming';
}

export function MyProgramList() {
  const entries = useMyPrograms();
  const colors = useColors();
  const [pastOpen, setPastOpen] = useState(false);
  const bySection = new Map<Section, Entry[]>();
  for (const program of entries.data ?? []) {
    const section = sectionFor(program);
    const list = bySection.get(section) ?? [];
    list.push(program);
    bySection.set(section, list);
  }
  return <>
    {entries.isPending && <Skeleton count={1} />}
    <ErrorText error={entries.error} retry={() => void entries.refetch()} />
    {entries.data?.length === 0 && <Empty title="신청한 프로그램이 없어요" icon="calendar">
      <NavRow href="/" title="활동 찾아보기" icon="compass" />
    </Empty>}
    {sections.map(([section, label]) => {
      const list = bySection.get(section);
      if (!list?.length) return null;
      const past = section === 'past';
      const ordered = [...list].sort((a, b) => {
        const aTime = a.nextStartsAt ?? a.startsAt ?? '';
        const bTime = b.nextStartsAt ?? b.startsAt ?? '';
        return past ? bTime.localeCompare(aTime) : aTime.localeCompare(bTime);
      });
      return <View key={section} style={{ gap: 4 }}>
        {past ? <Button label={pastOpen ? '지난 프로그램 접기' : '지난 프로그램 ' + list.length + '개'} compact variant="ghost"
          icon={pastOpen ? 'chevron-up' : 'chevron-down'} onPress={() => setPastOpen(!pastOpen)} />
          : <T type="h3" accessibilityRole="header">{label}</T>}
        {(!past || pastOpen) && ordered.map((program) => {
          const time = program.nextStartsAt ?? program.startsAt;
          const state = program.status === 'COMPLETED' && program.membershipState === 'CONFIRMED' ? '운영 완료' : memberLabel[program.membershipState];
          return <View key={program.id} style={{ borderBottomWidth: 1, borderColor: colors.border }}>
            <NavRow href={experienceHref(program.id)} title={program.title}
              subtitle={[state, time ? sessionTime(time) : '일정 미정'].join(' · ')} icon={section === 'action' ? 'bell' : 'calendar'} push />
          </View>;
        })}
      </View>;
    })}
  </>;
}
