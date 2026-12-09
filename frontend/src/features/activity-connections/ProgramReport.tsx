import { useState } from 'react';
import { Button, ErrorText, T } from '@/components/ui';
import { useActivityConnectionWrite } from './api';
import { SafetyForm } from './SafetyForm';

export function ProgramReport({ cohort, peer }: { cohort: string; peer?: string }) {
  const [open, setOpen] = useState(false);
  const [sent, setSent] = useState(false);
  const write = useActivityConnectionWrite();
  return <>
    {!open && <Button label={peer ? '참가자 신고' : '활동·운영자 신고'} variant="ghost" compact
      onPress={() => { setOpen(true); setSent(false); }} />}
    {open && <SafetyForm busy={write.isPending} allowBlock={Boolean(peer)} cancel={() => setOpen(false)}
      submit={(details) => write.mutate({ action: 'report_program', body: { cohort, peer, ...details } },
        { onSuccess: () => { setOpen(false); setSent(true); } })} />}
    <ErrorText error={write.error} />
    {sent && <T accessibilityLiveRegion="polite">신고가 접수됐어요.</T>}
  </>;
}
