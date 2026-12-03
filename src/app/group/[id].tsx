import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { Badge, Busy, Button, Card, colors, Empty, ErrorText, Field, Heading, Icon, NavRow, Row, Screen, T } from '@/components/ui';
import { command, query, queryClient, supabase, useApp, useCommand, useData } from '@/lib/api';
import { dateLabel, daysLeft, groupLabels, timeLabel } from '@/lib/format';
import type { Group, Meeting, Message, Person, Self } from '@/lib/types';

export default function GroupDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const uid = useApp((state) => state.uid);
  const self = useData<Self>('self');
  const group = useData<Group | null>('group', { id }, Boolean(id), 15000);
  const meetings = useData<Meeting[]>('meetings', {}, Boolean(group.data?.id), 15000);
  const chat = useData<Message[]>('chat', { id }, Boolean(group.data?.activatedAt), 10000);
  const update = useCommand();
  const [text, setText] = useState('');
  const [reply, setReply] = useState<Message>();
  const [older, setOlder] = useState<Message[]>([]);
  const [olderError, setOlderError] = useState<unknown>();
  const [end, setEnd] = useState(false);
  const [fetchingOlder, setFetchingOlder] = useState(false);
  const [settings, setSettings] = useState(false);
  const [leave, setLeave] = useState(false);
  const candidates = useData<Person[]>('recommendations', {}, settings);
  const activated = Boolean(group.data?.activatedAt);
  const latestMessageId = chat.data?.at(-1)?.id;

  useEffect(() => {
    if (!activated || !uid) return;
    const refreshChat = () => { void queryClient.invalidateQueries({ queryKey: [uid, 'chat', { id }] }); };
    const channel = supabase.channel(`group:${id}:${uid}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages', filter: `group_id=eq.${id}` }, refreshChat)
      .on('system', {}, ({ extension, status }) => {
        if (extension === 'postgres_changes' && status === 'ok') refreshChat();
      })
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') refreshChat();
      });
    return () => { void supabase.removeChannel(channel); };
  }, [uid, id, activated]);

  useEffect(() => {
    if (!latestMessageId || !uid) return;
    void command('mark_read', { groupId: id }).then(() => {
      void queryClient.invalidateQueries({ queryKey: [uid, 'groups'] });
    }).catch(() => undefined);
  }, [latestMessageId, uid, id]);

  if (group.isPending) return <Screen back><Busy /></Screen>;
  if (group.error) return <Screen back><ErrorText error={group.error} retry={() => void group.refetch()} /></Screen>;
  if (!group.data) return <Screen back><Empty title="열 수 없는 그룹이에요" /></Screen>;
  const item = group.data;
  const remaining = daysLeft(item.deadline, self.data?.now);
  const next = meetings.data?.find((m) => m.groupId === id && ['VOTING', 'FUNDING', 'CONFIRMED'].includes(m.status));
  const combined = [...new Map([...older, ...(chat.data ?? [])].map((m) => [m.id, m])).values()];
  const oldest = combined[0];
  const report = (params: { groupId?: string; userId?: string; messageId?: string }) => router.push({ pathname: '/report', params });
  async function earlier() {
    setFetchingOlder(true);
    setOlderError(undefined);
    try {
      const messages = await query<Message[]>('chat', { id, beforeAt: oldest.createdAt, beforeId: oldest.id });
      setOlder((previous) => [...messages, ...previous]);
      setEnd(messages.length < 60);
    } catch (error) { setOlderError(error); }
    finally { setFetchingOlder(false); }
  }

  return <Screen back>
    <Heading title={item.name} subtitle={item.description}
      action={<Button variant="ghost" label={settings ? '채팅 보기' : '그룹 설정'} icon={settings ? 'message-circle' : 'settings'} compact onPress={() => setSettings(!settings)} />} />
    <Card>
      <Row style={{ flexWrap: 'wrap' }}>
        <Badge icon="users">{groupLabels[item.status]} · {item.memberCount}명</Badge>
        {remaining !== null && !['VERIFIED','EXPIRED','DISBANDED'].includes(item.status) &&
          <Badge tone="warm" icon="clock">첫 만남까지 {remaining}일</Badge>}
      </Row>
      {next && <NavRow href={{ pathname: '/meeting/[id]', params: { id: next.id } }} title={next.title} subtitle={dateLabel(next.startsAt)} icon="calendar" />}
      {item.canChat && <Button label="약속 제안하기" variant="secondary" compact icon="calendar" onPress={() => router.push({ pathname: '/propose', params: { groupId: id } })} />}
    </Card>
    <ErrorText error={update.error} />
    {settings ? <>
      <Card><T type="h3">그룹 구성원</T>
        {item.members.map((member) => <Row key={member.id} style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <T>{member.nickname}{member.id === uid ? ' (나)' : ''}</T>
          {member.id !== uid && <Row>
            <Button label="차단" variant="ghost" compact onPress={() => update.mutate({ action: 'block', body: { userId: member.id } })} />
            <Button label="신고" variant="ghost" compact onPress={() => report({ userId: member.id })} />
          </Row>}
        </Row>)}
      </Card>
      {!['EXPIRED','DISBANDED'].includes(item.status) && item.memberCount < 6 && <Card>
        <T type="h3">친구 추가 초대</T>
        {candidates.isPending ? <Busy /> : <ErrorText error={candidates.error} retry={() => void candidates.refetch()} />}
        {candidates.data?.filter((person) => !item.members.some((member) => member.id === person.id)).map((person) =>
          <Row key={person.id} style={{ justifyContent: 'space-between' }}>
            <T>{person.nickname} · {person.region}</T>
            <Button label="초대" compact variant="secondary" disabled={update.isPending} onPress={() => update.mutate({ action: 'invite', body: { groupId: id, userId: person.id } })} />
          </Row>)}
      </Card>}
      <Card>
        <Button variant="ghost" label="그룹 신고" icon="flag" onPress={() => report({ groupId: id })} />
        <Button variant="danger" label={leave ? '그룹 탈퇴 확인' : '그룹 탈퇴'} icon="log-out" busy={update.isPending}
          onPress={() => leave ? update.mutate({ action: 'leave_group', body: { groupId: id } }, { onSuccess: () => router.replace('/groups') }) : setLeave(true)} />
        {leave && <Button variant="ghost" label="돌아가기" onPress={() => setLeave(false)} />}
      </Card>
    </> : !activated ? <Empty title="친구의 응답을 기다리고 있어요" icon="users"><T color={colors.muted}>3명이 모이면 단체 채팅이 열려요.</T></Empty> : <>
      <Row><Icon name="message-circle" /><T type="h3">단체 채팅</T></Row>
      {chat.isPending ? <Busy /> : chat.error ? <ErrorText error={chat.error} retry={() => void chat.refetch()} /> : <Card>
        {!end && combined.length >= 60 && <Button label="이전 메시지" variant="ghost" busy={fetchingOlder} onPress={() => void earlier()} />}
        <ErrorText error={olderError} />
        {combined.map((message) => message.kind === 'SYSTEM' ? <T key={message.id} type="caption" color={colors.muted}
          style={{ textAlign: 'center', backgroundColor: colors.bg, padding: 9, borderRadius: 12 }}>{message.text}</T> :
          <View key={message.id} style={{ gap: 4, alignSelf: message.author === uid ? 'flex-end' : 'flex-start', maxWidth: '94%' }}>
            <T type="caption" color={colors.muted}>{message.author === uid ? '나' : (message.name ?? '이전 구성원')} · {timeLabel(message.createdAt)}</T>
            <View style={{ backgroundColor: message.author === uid ? colors.soft : colors.bg, padding: 10, borderRadius: 12, gap: 3 }}>
              {message.replyText && <T numberOfLines={1} type="caption" color={colors.muted}>↳ {message.replyText}</T>}
              <T>{message.text}</T>
            </View>
            <Row>
              {item.canChat && <Button label="답장" compact variant="ghost" onPress={() => setReply(message)} />}
              {message.author !== uid && <Button label="신고" compact variant="ghost" onPress={() => report({ messageId: message.id })} />}
            </Row>
          </View>)}
      </Card>}
      {item.canChat ? <Card>
        {reply && <Row><T numberOfLines={1} style={{ flex: 1 }} type="caption">답장 · {reply.text}</T><Button label="취소" compact variant="ghost" onPress={() => setReply(undefined)} /></Row>}
        <Field label="그룹 메시지" placeholder="편하게 인사를 나눠 보세요." value={text} onChangeText={setText} maxLength={1500} multiline />
        <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <Row>{['👋','☕','🙂'].map((emoji) => <Button key={emoji} label={emoji} variant="ghost" compact onPress={() => setText((value) => (value + emoji).slice(0, 1500))} />)}</Row>
          <Button label="보내기" icon="send" disabled={!text.trim()} busy={update.isPending} onPress={() => update.mutate({ action: 'send_message', body: { groupId: id, text, replyId: reply?.id } },
            { onSuccess: () => { setText(''); setReply(undefined); } })} />
        </Row>
      </Card> : <T color={colors.muted}>지금은 채팅 기록을 읽을 수 있어요. 메시지를 보내려면 활동 중인 구성원 3명이 필요해요.</T>}
    </>}
  </Screen>;
}
