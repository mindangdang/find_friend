import { useState } from 'react';
import { Button, Card, ErrorText, Field, T } from '@/components/ui';
import { useProgramCommand } from './api';
import { localSchedule, ScheduleField, scheduleInput } from './ProgramFields';
import { sessionTime, type Dashboard } from './contract';

export function SessionEditor({ program, session, editable }: { program: Dashboard; session?: Dashboard['sessions'][number]; editable: boolean }) {
  const [editing, setEditing] = useState(!session);
  const [from, setFrom] = useState(session ? scheduleInput(session.startsAt) : '');
  const [to, setTo] = useState(session ? scheduleInput(session.endsAt) : '');
  const [agenda, setAgenda] = useState(session?.agenda ?? '');
  const submit = useProgramCommand();
  return <Card>
    {session && <T>{sessionTime(session.startsAt)} · {session.agenda}</T>}
    {editable && session && <Button label={editing ? '회차 수정 닫기' : '회차 수정'} variant="secondary" onPress={() => setEditing(!editing)} />}
    {editable && editing && <>
      <ScheduleField label="회차 시작" value={from} onChange={setFrom} />
      <ScheduleField label="회차 종료" value={to} onChange={setTo} />
      <Field label="회차 활동 내용" value={agenda} onChangeText={setAgenda} maxLength={350} />
      <Button label={session ? '회차 변경 저장' : '회차 일정 추가'} busy={submit.isPending}
        disabled={!localSchedule(from) || !localSchedule(to) || localSchedule(from) >= localSchedule(to) || agenda.trim().length < 2}
        onPress={() => submit.mutate({ action: 'ops_session', body: { id: program.id, version: program.version, session: session?.id,
          startsAt: localSchedule(from), endsAt: localSchedule(to), agenda } }, {
          onSuccess: () => { if (!session) { setFrom(''); setTo(''); setAgenda(''); } else setEditing(false); },
        })} />
      <ErrorText error={submit.error} />
    </>}
  </Card>;
}
