import { Empty, ErrorText, Heading, NavRow, Skeleton } from '@/components/ui';
import { useMyPrograms } from './api';
import { memberLabel } from './contract';
import { ProgramRow } from './ProgramCard';

export function MyProgramList() {
  const entries = useMyPrograms();
  return <>
    <Heading title="프로그램 일정" />
    {entries.isPending && <Skeleton />}
    {entries.error && <ErrorText error={entries.error} retry={() => void entries.refetch()} />}
    {entries.data?.length === 0 && <Empty title="신청한 프로그램이 없어요" icon="calendar">
      <NavRow href="/activities" title="체험 프로그램 보기" icon="compass" />
    </Empty>}
    {entries.data?.map((program) => <ProgramRow key={program.id} program={program} label={memberLabel[program.membershipState]} />)}
  </>;
}
