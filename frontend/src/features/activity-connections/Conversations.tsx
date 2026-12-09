import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Badge, Button, Card, Empty, ErrorText, Field, Heading, NavRow, Row, Screen, Skeleton, T } from '@/components/ui';
import { experienceHref, sessionTime } from '@/features/experience-programs/contract';
import { idSchema } from '@/infrastructure/supabase/contracts';
import {
  conversationHref, conversationScope, useActivityConnectionWrite, useActivityConversation, useContactSettings, useIntroductions,
} from './api';

import { SafetyForm } from './SafetyForm';

const states = {
  PENDING: '응답 대기', ACCEPTED: '대화 열림', DECLINED: '거절됨', WITHDRAWN: '종료됨',
};
const wrap = { flexWrap: 'wrap', gap: 8 } as const;

export function Conversations() {
  const inbox = useIntroductions();
  const write = useActivityConnectionWrite();
  const [report, setReport] = useState<string>();
  const [reason, setReason] = useState('');
  return <Screen pageWidth={700}>
    <Heading title="대화" />
    <NavRow href="/groups" title="내 그룹 채팅" icon="users" />
    <NavRow href="/joint-requests" title="공동 참여 제안" icon="calendar" />
    <Card><ContactSettings /></Card>
    <Heading title="주고받은 관심 요청" />
    {inbox.isPending && <Skeleton count={1} />}
    <ErrorText error={inbox.error ?? write.error} retry={inbox.error ? () => void inbox.refetch() : undefined} />
    {inbox.data?.length === 0 && <Empty title="주고받은 호감 메시지가 없어요" icon="message-circle" />}
    {inbox.data?.map((item) => <Card key={item.id}>
      <Row style={wrap}><Badge>{states[item.state]}</Badge><T type="small">{item.incoming ? '받음' : '보냄'}</T></Row>
      <Heading title={item.nickname} subtitle={item.activity ?? undefined} />
      <T>{item.body}</T>
      {item.scope === 'friend_group' ? <NavRow href="/my-group" title="내 그룹 확인" icon="users" /> :
        item.scope === 'recall' ? <NavRow href={{ pathname: '/experience-session/[id]', params: { id: item.context } }} title="함께한 회차 확인" icon="calendar" /> :
        <NavRow href={item.scope === 'program' ? experienceHref(item.context) : { pathname: '/group-recruitment/[id]', params: { id: item.context } }}
          title="활동 확인" icon="calendar" />}
      {item.state === 'ACCEPTED' && <NavRow href={conversationHref('private', item.id)} title="개인 대화 열기" icon="message-circle" />}
      <Row style={wrap}>
        {item.incoming && item.state === 'PENDING' && <>
          <Button label="대화 수락" compact busy={write.isPending} onPress={() => write.mutate({ action: 'accept', body: { id: item.id } })} />
          <Button label="거절" compact variant="secondary" busy={write.isPending}
            onPress={() => write.mutate({ action: 'decline', body: { id: item.id } })} />
        </>}
        {(!item.incoming && item.state === 'PENDING' || item.state === 'ACCEPTED') &&
          <Button label={item.state === 'ACCEPTED' ? '대화 종료' : '메시지 철회'} compact variant="ghost" busy={write.isPending}
            onPress={() => write.mutate({ action: 'withdraw', body: { id: item.id } })} />}
        {item.incoming && <Button label="메시지 신고" compact variant="ghost" onPress={() => { setReport(item.id); setReason(''); }} />}
        <Button label="상대 차단" compact variant="ghost" busy={write.isPending}
          onPress={() => write.mutate({ action: 'block', body: { id: item.id } })} />
      </Row>
      {report === item.id && <ReportForm reason={reason} setReason={setReason} busy={write.isPending}
        cancel={() => setReport(undefined)} submit={() => write.mutate({
          action: 'report_introduction', body: { id: item.id, text: reason },
        }, { onSuccess: () => setReport(undefined) })} />}
    </Card>)}
  </Screen>;
}

export function ContactSettings() {
  const setting = useContactSettings();
  const write = useActivityConnectionWrite();
  return <>
    <Heading title="활동 호감 메시지 수신" />
    <T type="small">참가자 공개에 동의한 활동에서 받을 수 있어요. 하루 최대 3개까지 무료로 보내고 받을 수 있어요.</T>
    <Button label={setting.data ? '호감 메시지 수신 끄기' : '호감 메시지 수신 켜기'} variant="secondary"
      disabled={setting.data === undefined} busy={write.isPending}
      onPress={() => write.mutate({ action: 'set_settings', body: { enabled: !setting.data } })} />
    <ErrorText error={setting.error ?? write.error} />
  </>;
}

export function ActivityConversation() {
  const params = useLocalSearchParams<{ id: string; scope?: string }>();
  const scope = conversationScope.safeParse(params.scope).data;
  const id = idSchema.safeParse(params.id).data;
  const read = useActivityConversation(scope ?? 'private', id ?? '', Boolean(scope && id));
  const write = useActivityConnectionWrite();
  const [text, setText] = useState('');
  const [report, setReport] = useState<string>();
  const [reason, setReason] = useState('');
  const data = read.error ? undefined : read.data;
  const title = scope === 'private' ? data?.context?.nickname ?? '개인 대화' : scope === 'pod' ? '내 소그룹 대화' : '참여 전 활동 대화';
  const context = { scope, context: id };
  return <Screen back pageWidth={700}>
    <Heading title={title} subtitle={scope === 'private' ? data?.context?.activity ?? undefined : scope === 'pod' ? '함께 활동할 소그룹 구성원과 이야기할 수 있어요.' : '준비물이나 활동 분위기를 물어보세요.'} />
    {scope && scope !== 'private' && scope !== 'pod' && <T type="small">이 대화에 글을 써도 활동 참가 상태는 그대로예요. 닉네임과 참가 상태가 표시됩니다.</T>}
    {!scope || !id ? <Empty title="열 수 없는 대화예요" /> : read.isPending && <Skeleton />}
    <ErrorText error={read.error ?? write.error} retry={read.error ? () => void read.refetch() : undefined} />
    {data && <>
      {data.posts.length === 0 && <Empty title="아직 대화가 없어요" icon="message-circle" />}
      {data.posts.map((message) => <Card key={message.id}>
        <Row style={wrap}>
          <T type="h3">{message.mine ? '나' : message.nickname}</T>
          {message.role ? <Badge>{message.role}</Badge> : null}
          <T type="small">{sessionTime(message.createdAt)}</T>
        </Row>
        <T selectable>{message.text}</T>
        {!message.mine && <Row style={wrap}>
          <Button label="이 글 신고" compact variant="ghost" onPress={() => { setReason(''); setReport(message.id); }} />
          <Button label="작성자 차단" compact variant="ghost" busy={write.isPending}
            onPress={() => write.mutate({ action: 'block_post', body: { ...context, id: message.id } })} />
        </Row>}
        {report === message.id && (scope === 'pod'
          ? <SafetyForm busy={write.isPending} allowMove allowBlock cancel={() => setReport(undefined)}
            submit={(details) => write.mutate({ action: 'report_post', body: { ...context, id: message.id, ...details } },
              { onSuccess: () => setReport(undefined) })} />
          : <ReportForm reason={reason} setReason={setReason} busy={write.isPending}
            cancel={() => setReport(undefined)} submit={() => write.mutate({
              action: 'report_post', body: { ...context, id: message.id, text: reason },
            }, { onSuccess: () => setReport(undefined) })} />)}
      </Card>)}
      <Card>
        <Field label="메시지" value={text} onChangeText={setText} maxLength={400} multiline />
        <Button label="보내기" icon="send" busy={write.isPending} disabled={!text.trim()}
          onPress={() => write.mutate({ action: 'post', body: { ...context, text } }, { onSuccess: () => setText('') })} />
      </Card>
    </>}
  </Screen>;
}

function ReportForm({ reason, setReason, busy, cancel, submit }: {
  reason: string; setReason: (value: string) => void; busy: boolean; cancel: () => void; submit: () => void;
}) {
  return <>
    <Field label="신고 사유" value={reason} onChangeText={setReason} maxLength={400} multiline />
    <Row style={wrap}>
      <Button label="신고 접수" variant="danger" compact busy={busy} disabled={!reason.trim()} onPress={submit} />
      <Button label="취소" variant="ghost" compact onPress={cancel} />
    </Row>
  </>;
}
