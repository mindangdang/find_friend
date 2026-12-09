import { useState } from 'react';
import { z } from 'zod';
import { Button, ErrorText, Field, Heading, T } from '@/components/ui';
import { getLocalAiOrigin } from '@/features/ai/config';
import { supabase } from '@/lib/api';

const programCopy = z.object({ description: z.string().max(2000), requirements: z.string().max(350) });
type Draft = z.infer<typeof programCopy>;

export function ProgramCopyDraft({ onUse }: { onUse: (draft: Draft) => void }) {
  const origin = getLocalAiOrigin();
  const [open, setOpen] = useState(false);
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<Draft>();
  const [error, setError] = useState<Error>();
  if (!origin) return null;
  const facts = notes.split('\n').map((line) => line.trim()).filter(Boolean);
  const valid = facts.length >= 2 && facts.length <= 8 && facts.every((fact) => fact.length >= 2 && fact.length <= 240);

  async function suggest() {
    if (!valid || busy) return;
    setBusy(true);
    setDraft(undefined);
    setError(undefined);
    try {
      const { data } = await supabase.auth.getSession();
      if (!data.session) throw new Error('다시 로그인한 뒤 시도해 주세요.');
      const response = await fetch(origin + '/api/v1/ai/programs/draft', {
        method: 'POST', cache: 'no-store', credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(18_000),
        headers: { Authorization: 'Bearer ' + data.session.access_token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ facts }),
      });
      if (!response.ok) throw new Error();
      const result = programCopy.parse(await response.json());
      if (!result.description && !result.requirements) throw new Error();
      setDraft(result);
    } catch (failure) {
      setError(new Error(failure instanceof Error && failure.message === '다시 로그인한 뒤 시도해 주세요.' ? failure.message :
        '초안을 만들지 못했어요. 다시 시도하거나 아래에 직접 작성할 수 있어요.'));
    } finally {
      setBusy(false);
    }
  }

  return <>
    <Button label={open ? '소개 작성 도움말 닫기' : 'AI로 소개 정리하기'} compact variant="ghost" onPress={() => setOpen(!open)} />
    {open && <>
      <Field label="실제로 확인한 운영 내용" multiline maxLength={2000} value={notes}
        placeholder={'진행 순서, 함께하는 방식, 준비물을 줄마다 적어 주세요.\n최대 8줄까지 입력할 수 있어요.'}
        onChangeText={(value) => { setDraft(undefined); setNotes(value); }} />
      <Button label="입력한 내용으로 초안 만들기" variant="secondary" busy={busy} disabled={!valid} onPress={() => void suggest()} />
      <ErrorText error={error} />
      {draft && <>
        {draft.description ? <><Heading title="활동 소개 초안" /><T>{draft.description}</T></> : null}
        {draft.requirements ? <><Heading title="참여 안내 초안" /><T>{draft.requirements}</T></> : null}
        <Button label="이 초안을 소개와 참여 안내에 반영" variant="secondary" onPress={() => {
          onUse(draft);
          setDraft(undefined);
          setOpen(false);
        }} />
      </>}
    </>}
  </>;
}
