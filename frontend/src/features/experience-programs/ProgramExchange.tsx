import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { z } from 'zod';
import { Button, Card, Choice, ErrorText, Field, Heading, Row, T } from '@/components/ui';
import { rpcOutput } from '@/infrastructure/supabase/rpc';
import { queryClient, useApp } from '@/lib/api';

const methods = { ALL: '전체 공동 활동', MIXED: '혼합 팀 활동', ROTATION: '순환형 체험', OPEN: '자유 교류' } as const;
const formats = ['ALL', 'MIXED', 'ROTATION', 'OPEN'] as const;
const exchangeSchema = z.object({ multipleGroups: z.boolean(), methods: z.array(z.enum(formats)), together: z.string() });
type Exchange = z.infer<typeof exchangeSchema>;
const empty: Exchange = { multipleGroups: true, methods: [], together: '' };

function useExchange(id: string) {
  const uid = useApp((state) => state.uid);
  const queryKey = [uid, 'program_exchange', id];
  return { queryKey, ...useQuery({ queryKey, queryFn: () => rpcOutput('program_exchange', 'read', { id }, exchangeSchema.nullable()) }) };
}

export function ProgramExchange({ id }: { id: string }) {
  const plan = useExchange(id);
  if (!plan.data) return <ErrorText error={plan.error} />;
  return <Card>
    <Heading title="그룹 간 교류" />
    <T>{plan.data.multipleGroups ? '여러 친구 그룹이 참여할 수 있어요.' : '운영자가 여러 친구 그룹의 공동 참여를 안내하지 않는 프로그램이에요.'}</T>
    {plan.data.methods.length > 0 && <T>{plan.data.methods.map((method) => methods[method]).join(' · ')}</T>}
    {Boolean(plan.data.together) && <T>기존 그룹과 함께하는 구간 · {plan.data.together}</T>}
    {plan.data.methods.includes('MIXED') && <T type="small">임시 팀 교류는 동의한 참가자끼리 진행해요. 기존 친구 그룹은 계속 유지돼요.</T>}
  </Card>;
}

export function ProgramExchangeEditor({ id }: { id: string }) {
  const plan = useExchange(id);
  const [draft, setDraft] = useState<Exchange>();
  const write = useMutation({
    mutationFn: (value: Exchange) => rpcOutput('program_exchange', 'save', { id, ...value }, exchangeSchema),
    onSuccess: (value) => { queryClient.setQueryData(plan.queryKey, value); setDraft(undefined); },
  });
  return <Card>
    <Heading title="그룹 간 교류 안내" subtitle={plan.data ? '참가자 화면에 안내가 표시돼요.' : undefined} />
    <Button label={draft ? '교류 안내 편집 닫기' : '교류 안내 편집'} variant="secondary" disabled={plan.isPending}
      onPress={() => setDraft(draft ? undefined : plan.data ?? empty)} />
    {draft && <>
      <Choice label="여러 친구 그룹 참여 가능" active={draft.multipleGroups}
        onPress={() => setDraft({ ...draft, multipleGroups: !draft.multipleGroups })} />
      <Row style={{ flexWrap: 'wrap' }}>
        {formats.map((item) => <Choice key={item} label={methods[item]} active={draft.methods.includes(item)}
          onPress={() => setDraft({ ...draft, methods: draft.methods.includes(item) ? draft.methods.filter((method) => method !== item) : [...draft.methods, item] })} />)}
      </Row>
      <Field label="기존 그룹과 함께하는 구간" value={draft.together} maxLength={180} multiline
        onChangeText={(together) => setDraft({ ...draft, together })} />
      <Button label="교류 안내 저장" busy={write.isPending} onPress={() => write.mutate(draft)} />
    </>}
    <ErrorText error={write.error ?? plan.error} />
  </Card>;
}
