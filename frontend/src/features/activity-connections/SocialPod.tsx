import { useState } from 'react';
import { Button, Choice, ErrorText, NavRow, Row, T } from '@/components/ui';
import { SafetyForm } from './SafetyForm';
import { conversationHref, useActivityConnectionWrite, usePodStatus } from './api';

export function SocialPod({ cohort }: { cohort: string }) {
  const query = usePodStatus(cohort);
  const write = useActivityConnectionWrite();
  const [expanded, setExpanded] = useState(false);
  const [target, setTarget] = useState<string>();
  const data = query.error ? undefined : query.data;
  if (!data?.eligible) return <ErrorText error={query.error} retry={() => void query.refetch()} />;
  const context = { scope: 'pod', cohort };
  return <>
    <T type="h3" accessibilityRole="header">내 소그룹</T>
    {!data.enabled && <T>같은 기수에서 교류에 동의한 참가자끼리 3~6명씩 활동해요. 기수 참가 조건은 그대로예요.</T>}
    <Button compact variant="secondary" busy={write.isPending}
      label={data.enabled ? '소그룹 참여 철회' : '소그룹 교류에 참여'}
      onPress={() => write.mutate({ action: 'opt', body: { ...context, enabled: !data.enabled } })} />
    {data.enabled && !data.room && <>
      <T accessibilityLiveRegion="polite">편성을 기다리는 중이에요. 함께하고 싶은 사람을 선택하면 서로 선택했을 때 편성에 반영해요.</T>
      <Row style={{ flexWrap: 'wrap' }}>{data.people.map((person) => <Choice key={person.id} label={person.nickname + ' 소그룹 희망'}
        active={person.selected} onPress={() => write.mutate({ action: 'prefer',
          body: { ...context, peer: person.id, enabled: !person.selected } })} />)}</Row>
    </>}
    {data.room && <>
      <NavRow href={conversationHref('pod', data.room)} title="미리 인사 나누기" icon="message-circle" />
      <NavRow href="/activities" title="조원과 같이할 다음 활동 둘러보기" subtitle="마음에 드는 활동 링크를 골라 조 대화에 나눌 수 있어요." icon="calendar" />
      <Button variant="ghost" compact label={expanded ? '구성원과 이동 닫기' : '구성원과 이동'} onPress={() => setExpanded(!expanded)} />
    </>}
    {data.room && expanded && <>
      <Button variant="secondary" compact label="다른 소그룹 기다리기" busy={write.isPending}
        onPress={() => write.mutate({ action: 'move', body: context })} />
      {data.people.map((person) => <Row key={person.id} style={{ flexWrap: 'wrap' }}>
        <T>{person.nickname}</T>
        <Button variant="ghost" compact label={person.nickname + ' 신고'} onPress={() => setTarget(person.id)} />
        <Button variant="ghost" compact label={person.nickname + ' 차단'} busy={write.isPending}
          onPress={() => write.mutate({ action: 'block_member', body: { ...context, peer: person.id } })} />
      </Row>)}
      {target && <SafetyForm key={target} busy={write.isPending} allowMove allowBlock cancel={() => setTarget(undefined)}
        submit={(details) => write.mutate({ action: 'report_member', body: { ...context, peer: target, ...details } },
          { onSuccess: () => setTarget(undefined) })} />}
    </>}
    <ErrorText error={write.error} />
  </>;
}
