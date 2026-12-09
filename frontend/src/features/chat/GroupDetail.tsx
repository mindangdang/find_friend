import { CommunityActivity, DiscoveryPreview } from '@/features/people-discovery/DiscoveryPreview';
import { peopleHref } from '@/features/people-discovery/api';
import { router, useLocalSearchParams } from 'expo-router';
import { type ComponentRef, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { FlatList, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Badge, Busy, Button, Card, useColors, Empty, ErrorText, Heading, Icon, NavRow, Row, Screen, T } from '@/components/ui';
import { useActivity, useExperienceFlags } from '@/features/activities/api';
import { GroupPreflight, useGroupPreflight } from '@/features/groups/preflight';
import { GroupChatActions } from '@/features/friend-groups/GroupChatActions';
import { layout } from '@/design/tokens';
import { command, queryClient, supabase, useApp, useCommand, useData } from '@/lib/api';
import { dateLabel, daysLeft, groupLabels, timeLabel } from '@/lib/format';
import type { Message, Person } from '@/lib/types';
import { loadMessages, useChat } from './api';

export default function GroupDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const uid = useApp((state) => state.uid);
  return <GroupContent key={`${uid}:${id}`} id={id} uid={uid} />;
}

function GroupContent({ id, uid }: { id: string; uid: string | null }) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const self = useData('self');
  const flags = useExperienceFlags();
  const group = useData('group', { id }, Boolean(id), 15000);
  const meetings = useData('meetings', {}, Boolean(group.data?.id), 15000);
  const chat = useChat(id, Boolean(group.data?.activatedAt));
  const update = useCommand();
  const [text, setText] = useState('');
  const [loadedAt] = useState(Date.now);
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const [reply, setReply] = useState<Message>();
  const [older, setOlder] = useState<Message[]>([]);
  const [olderError, setOlderError] = useState<unknown>();
  const [end, setEnd] = useState(false);
  const [fetchingOlder, setFetchingOlder] = useState(false);
  const [settings, setSettings] = useState(false);
  const [leave, setLeave] = useState(false);
  const [candidateOffset, setCandidateOffset] = useState(0);
  const [invitee, setInvitee] = useState<Person>();
  const list = useRef<FlatList<Message>>(null);
  const historyGeneration = useRef(0);
  const revisionSeen = useRef<number | undefined>(undefined);
  const hasRoom = Boolean(group.data && !['EXPIRED', 'DISBANDED'].includes(group.data.status)
    && group.data.memberCount + group.data.pendingCount < 6);
  const canInvite = hasRoom && !group.data?.friendGroup && self.data?.socialMode === 'E';
  const candidates = useData('group_candidates', { id, offset: candidateOffset }, settings && canInvite);
  const preflight = useGroupPreflight(invitee ? [invitee.id] : [], settings && canInvite && Boolean(invitee), id);
  const activated = Boolean(group.data?.activatedAt);
  const member = Boolean(group.data?.id);
  const revision = useQuery({
    queryKey: [uid, 'chatPolicy'],
    enabled: Boolean(uid && activated),
    refetchInterval: 10000,
    queryFn: async () => {
      const { data, error } = await supabase.from('chat_policy_revisions').select('revision').maybeSingle();
      if (error) throw error;
      return Number(data?.revision ?? 0);
    },
  });
  const latestMessageId = chat.data?.at(-1)?.id;
  const combined = useMemo(() => [...new Map([...older, ...(chat.data ?? [])].map((message) => [message.id, message])).values()], [older, chat.data]);

  const resetHistory = useCallback(() => {
    historyGeneration.current++;
    setReply(undefined);
    setOlder([]);
    setOlderError(undefined);
    setEnd(false);
    setFetchingOlder(false);
  }, []);

  const refreshPrivacy = useCallback(() => {
    resetHistory();
    const key = [uid, 'chat', { id }];
    void queryClient.cancelQueries({ queryKey: key }).then(() => {
      queryClient.setQueryData(key, []);
      void Promise.all(['chat', 'groups', 'notifications', 'discovery_map'].map((kind) =>
        queryClient.invalidateQueries({ queryKey: [uid, kind] })));
    });
  }, [resetHistory, uid, id]);

  useEffect(() => {
    if (revision.data === undefined) return;
    if (revisionSeen.current !== undefined && revisionSeen.current !== revision.data) refreshPrivacy();
    revisionSeen.current = revision.data;
  }, [revision.data, refreshPrivacy]);

  useEffect(() => {
    if (!member || !uid) return;
    const refreshChat = () => {
      void queryClient.invalidateQueries({ queryKey: [uid, 'chat', { id }] });
      if (!activated) void queryClient.invalidateQueries({ queryKey: [uid, 'group', { id }] });
    };
    const channel = supabase.channel(`group:${id}:${uid}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages', filter: `group_id=eq.${id}` }, refreshChat)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'chat_policy_revisions', filter: `viewer=eq.${uid}` }, () => {
        refreshPrivacy();
        void queryClient.invalidateQueries({ queryKey: [uid, 'chatPolicy'] });
      })
      .on('system', {}, ({ extension, status }) => {
        if (extension === 'postgres_changes' && status === 'ok') refreshChat();
      })
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') refreshChat();
      });
    return () => { void supabase.removeChannel(channel); };
  }, [uid, id, member, activated, refreshPrivacy]);

  useEffect(() => {
    if (!latestMessageId || !uid) return;
    void command({ action: 'mark_read', body: { groupId: id } }).then(() => {
      void queryClient.invalidateQueries({ queryKey: [uid, 'groups'] });
    }).catch(() => undefined);
  }, [latestMessageId, uid, id]);

  if (group.isPending) return <Screen back><Busy /></Screen>;
  if (group.error) return <Screen back><ErrorText error={group.error} retry={() => void group.refetch()} /></Screen>;
  if (!group.data) return <Screen back><Empty title="열 수 없는 그룹이에요" /></Screen>;
  const item = group.data;
  const remaining = daysLeft(item.deadline, self.data?.now);
  const next = meetings.data?.find((m) => m.groupId === id && ['VOTING', 'FUNDING', 'CONFIRMED'].includes(m.status));
  const oldest = combined[0];
  const report = (params: { groupId?: string; userId?: string; messageId?: string }) => router.push({ pathname: '/report', params });
  async function earlier() {
    if (!oldest || revision.data === undefined) return;
    const generation = historyGeneration.current;
    setFetchingOlder(true);
    setOlderError(undefined);
    try {
      const messages = await loadMessages(id, oldest);
      if (generation !== historyGeneration.current) return;
      setOlder((previous) => [...messages, ...previous]);
      setEnd(messages.length < 60);
    } catch (error) { if (generation === historyGeneration.current) setOlderError(error); }
    finally { if (generation === historyGeneration.current) setFetchingOlder(false); }
  }

  const summary = <View style={{ gap: 11, paddingBottom: 8 }}>
    <Heading title={item.name} subtitle={item.description} />
    {Boolean(item.intentTitle) && <Badge icon="calendar">{item.intentTitle}</Badge>}
    <Row style={{ flexWrap: 'wrap', gap: 5 }}>
      <Badge icon="users">{groupLabels[item.status]} · {item.memberCount}명</Badge>
      {remaining !== null && !['VERIFIED', 'EXPIRED', 'DISBANDED'].includes(item.status) &&
        <Badge tone="attention" icon="clock">첫 만남까지 {remaining}일</Badge>}
    </Row>
    <T type="small" color={colors.textSecondary}>구성원 · {item.members.map((member) => member.nickname).join(', ')}</T>
    {item.friendGroup ? <NavRow href="/my-group" title="내 그룹 활동과 멤버" icon="users" /> : <>
      <NavRow href={peopleHref('community', id)} title="이 모임에서 사람 찾기" icon="users" />
      <CommunityActivity id={id} />
      <DiscoveryPreview id={id} scope="community" />
    </>}
    {next && <NavRow href={{ pathname: '/meeting/[id]', params: { id: next.id } }} title={next.title} subtitle={dateLabel(next.startsAt)} icon="calendar" />}
    <Row style={{ flexWrap: 'wrap' }}>
      {!item.friendGroup && activated && flags.data?.activities && <Button label="그룹 소개와 기록" variant="ghost" compact icon="map"
        onPress={() => router.push({ pathname: '/group-experience', params: { groupId: id } })} />}
      {!item.friendGroup && item.canChat && self.data?.socialMode === 'E' && <Button label="약속 제안하기" variant="secondary" compact icon="calendar" onPress={() => router.push({ pathname: '/propose', params: { groupId: id } })} />}
      {!item.friendGroup && item.status === 'VERIFIED' && self.data?.socialMode === 'E' && <Button label="이 그룹에서 번개약속 제안" variant="ghost" compact
        icon="zap" onPress={() => router.push({ pathname: '/lightning-new', params: { groupId: id } })} /> }
      <Button variant="ghost" label={settings ? '채팅 보기' : '그룹 설정'} icon={settings ? 'message-circle' : 'settings'} compact onPress={() => setSettings(!settings)} />
    </Row>
    <ErrorText error={update.error} />
  </View>;

  if (settings || !activated) return <Screen back>
    {summary}
    {settings ? <>
      {!item.friendGroup && !['EXPIRED', 'DISBANDED'].includes(item.status) && <NavRow
        href={{ pathname: '/group-recruitment-settings/[id]', params: { id } }}
        title="모집 설정과 가입 신청" icon="users" />}
      <Card><T type="h3">그룹 구성원</T>
        {item.members.map((member) => <Row key={member.id} style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <T>{member.nickname}{member.id === uid ? ' (나)' : ''}</T>
          {member.id !== uid && <Row>
            <Button label="차단" variant="ghost" compact onPress={() => update.mutate({ action: 'block', body: { userId: member.id } }, { onSuccess: refreshPrivacy })} />
            <Button label="신고" variant="ghost" compact onPress={() => report({ userId: member.id })} />
          </Row>}
        </Row>)}
      </Card>
      {hasRoom && !canInvite && self.data?.socialMode === 'I' &&
        <T color={colors.textSecondary}>새 친구를 추가하려면 내 정보에서 E 모드로 바꿔 주세요.</T>}
      {canInvite && <Card>
        <T type="h3">친구 추가 초대</T>
        {candidates.isPending ? <Busy /> : <ErrorText error={candidates.error} retry={() => void candidates.refetch()} />}
        {candidates.data?.length === 0 && <T color={colors.textSecondary}>지금 초대할 수 있는 친구가 없어요.</T>}
        {candidates.data?.map((person) =>
          <Row key={person.id} style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
            <T>{person.nickname} · {person.region}</T>
            <Button label={invitee?.id === person.id ? '선택됨' : '이동 시간 확인'} compact variant="secondary" disabled={update.isPending || invitee?.id === person.id} onPress={() => setInvitee(person)} />
          </Row>)}
        {invitee && <>
          <T type="small">{invitee.nickname}님 초대</T>
          <GroupPreflight check={preflight} />
          <Button label="추가 초대 보내기" icon="send" busy={update.isPending}
            disabled={Boolean(preflight.error) || preflight.data?.state !== 'ready'}
            onPress={() => update.mutate({ action: 'invite', body: { groupId: id, userId: invitee.id } }, {
              onSuccess: () => setInvitee(undefined), onError: () => void preflight.refetch(),
            })} />
        </>}
        <Row>
          {candidateOffset > 0 && <Button label="이전 후보" variant="ghost" compact onPress={() => setCandidateOffset(candidateOffset - 24)} />}
          {candidates.data?.length === 24 && <Button label="다음 후보" variant="ghost" compact onPress={() => setCandidateOffset(candidateOffset + 24)} />}
        </Row>
      </Card>}
      <Card>
        <Button variant="ghost" label="그룹 신고" icon="flag" onPress={() => report({ groupId: id })} />
        <Button variant="danger" label={leave ? '그룹 탈퇴 확인' : '그룹 탈퇴'} icon="log-out" busy={update.isPending}
          onPress={() => leave ? update.mutate({ action: 'leave_group', body: { groupId: id } }, { onSuccess: () => router.replace('/groups') }) : setLeave(true)} />
        {leave && <Button variant="ghost" label="돌아가기" onPress={() => setLeave(false)} />}
      </Card>
    </> : <Empty title={item.status === 'FORMING' ? '친구의 응답을 기다리고 있어요' : '모집이 종료됐어요'} icon="users">
      <T color={colors.textSecondary}>참여 {item.memberCount}명 · 응답 대기 {item.pendingCount}명 · 거절 {item.declinedCount}명</T>
      {item.status === 'FORMING' && <T color={colors.textSecondary}>3명이 모이면 단체 채팅이 열려요.</T>}
    </Empty>}
  </Screen>;

  const send = () => update.mutate({ action: 'send_message', body: { groupId: id, text, replyId: reply?.id } }, {
    onSuccess: () => { setText((draft) => draft === text ? '' : draft); setReply(undefined); list.current?.scrollToEnd({ animated: false }); },
  });
  const composer = item.canChat && <View style={{ gap: 4 }}>
    {reply && <Row style={{ paddingLeft: 9 }}><T numberOfLines={1} style={{ flex: 1 }} type="caption">답장 · {reply.text}</T>
      <Button label="취소" compact variant="ghost" onPress={() => setReply(undefined)} /></Row>}
    <Row style={{ alignItems: 'flex-end' }}>
      <TextInput ref={input} accessibilityLabel="그룹 메시지" placeholder="그룹에 메시지 보내기" placeholderTextColor={colors.textMuted}
        selectionColor={colors.selection} cursorColor={colors.textPrimary}
        value={text} onChangeText={setText} maxLength={1500} multiline style={{
          flex: 1, borderRadius: 15, borderColor: colors.borderStrong, borderWidth: StyleSheet.hairlineWidth, fontSize: 16,
          minHeight: 48, maxHeight: 105, paddingHorizontal: 10, paddingVertical: 11, color: colors.textPrimary, backgroundColor: colors.surface,
        }} />
      <Button label="보내기" icon="send" compact disabled={!text.trim()} busy={update.isPending} onPress={send} />
    </Row>
  </View>;
  return <Screen back scroll={false} dock={composer}>
    <FlatList ref={list} data={combined} keyExtractor={(message) => message.id} keyboardShouldPersistTaps="handled" initialNumToRender={10}
      contentContainerStyle={{
        width: '100%', maxWidth: layout.maxWidth, alignSelf: 'center', paddingHorizontal: layout.gutter,
        paddingTop: 12, paddingBottom: Math.max(insets.bottom, 12) + (composer ? reply ? 140 : 90 : 22),
      }}
      ListHeaderComponent={<View style={{ gap: 8, paddingBottom: 14 }}>
        {summary}
        <Row><Icon name="message-circle" /><T type="h3" accessibilityRole="header">단체 채팅</T></Row>
        {item.friendGroup && item.canChat && <GroupChatActions room={id} now={self.data ? Date.parse(self.data.now) : loadedAt}
          showStarters={chat.isSuccess && !combined.some((message) => message.kind === 'TEXT') && !text.trim()}
          draft={(value) => { setText((current) => current.trim() ? current : value); input.current?.focus(); }} />}
        {!item.canChat && <T color={colors.textSecondary}>
          지금은 채팅 기록을 읽을 수 있어요. 메시지를 보내려면 활동 중인 구성원 {item.friendGroup ? 2 : 3}명이 필요해요.
        </T>}
        {!end && combined.length >= 60 && <Button label="이전 메시지" variant="ghost" busy={fetchingOlder} disabled={revision.data === undefined} onPress={() => void earlier()} />}
        <ErrorText error={olderError} />
      </View>}
      ListEmptyComponent={chat.isPending ? <Busy /> : chat.error ? <ErrorText error={chat.error} retry={() => void chat.refetch()} /> :
        <Empty title="아직 메시지가 없어요" icon="message-circle" />}
      renderItem={({ item: message }) => message.kind === 'SYSTEM' ?
        <T type="caption" color={colors.textSecondary} style={{
          textAlign: 'center', borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, padding: 9, borderRadius: 11, marginBottom: 9,
        }}>{message.text}</T> :
        message.activityId && flags.data?.activities ? <ActivityMessage id={message.activityId} title={message.text} groupId={id}
          canPropose={!item.friendGroup && item.canChat && self.data?.socialMode === 'E'} /> :
        <View style={{ gap: 4, marginBottom: 8, alignSelf: message.author === uid ? 'flex-end' : 'flex-start', maxWidth: '91%' }}>
          <T type="caption" color={colors.textSecondary}>{message.author === uid ? '나' : (message.name ?? '이전 구성원')} · {timeLabel(message.createdAt)}</T>
          <View style={{
            backgroundColor: message.author === uid ? colors.actionPrimary : colors.surface, paddingHorizontal: 12, paddingVertical: 9, borderRadius: 14, gap: 3,
          }}>
            {Boolean(message.replyText) && <T numberOfLines={1} type="caption" color={message.author === uid ? colors.actionForeground : colors.textSecondary}>↳ {message.replyText}</T>}
            <T color={message.author === uid ? colors.actionForeground : colors.textPrimary}>{message.text}</T>
          </View>
          <Row style={{ flexWrap: 'wrap' }}>
            {item.canChat && <Button label="답장" compact variant="ghost" onPress={() => setReply(message)} />}
            {message.author !== uid && <Button label="신고" compact variant="ghost" onPress={() => report({ messageId: message.id })} />}
          </Row>
        </View>} />
  </Screen>;
}

function ActivityMessage({ id, title, groupId, canPropose }: { id: string; title: string; groupId: string; canPropose: boolean }) {
  const activity = useActivity(id);
  const colors = useColors();
  return <Card style={{ marginBottom: 9, padding: 12 }}>
    <Badge icon="compass">공유한 놀거리</Badge>
    <T type="h3">{title}</T>
    {activity.data ? <Row style={{ flexWrap: 'wrap' }}>
      <Button label="활동 자세히" variant="ghost" compact onPress={() => router.push({ pathname: '/activity/[id]', params: { id } })} />
      {canPropose && activity.data.hasPublicPlace && <Button label="이 활동으로 약속 제안" variant="secondary" compact icon="calendar"
        onPress={() => router.push({ pathname: '/propose', params: { groupId, activity: id } })} />}
    </Row> : activity.isPending ? null : <T type="small" color={colors.textSecondary}>지금은 세부 정보를 열 수 없어요.</T>}
  </Card>;
}
