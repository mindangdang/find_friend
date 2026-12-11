import { CommunityActivity, DiscoveryPreview } from '@/features/people-discovery/DiscoveryPreview';
import { peopleHref } from '@/features/people-discovery/api';
import { randomUUID } from 'expo-crypto';
import { router, useLocalSearchParams } from 'expo-router';
import { type ComponentRef, useRef, useState, useSyncExternalStore } from 'react';
import { FlatList, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Badge, Busy, Button, useColors, Empty, ErrorText, Heading, Icon, NavRow, Row, Screen, T } from '@/components/ui';
import { useExperienceFlags } from '@/features/activities/api';
import { ChatGroupSettings, useChatGroupSettings } from '@/features/groups/ChatGroupSettings';
import { GroupChatActions } from '@/features/friend-groups/GroupChatActions';
import { ChatMemberIntroductions, RequiredChatIntro } from '@/features/friend-groups/GroupChatIntro';
import { layout } from '@/design/tokens';
import { useApp, useCommand, useData } from '@/lib/api';
import type { ChatReward } from '@/lib/app-contract';
import { dateLabel, daysLeft, groupLabels } from '@/lib/format';
import type { Message } from '@/lib/types';
import { useGroupChat } from './useGroupChat';
import { ChatComposer, createChatDraft } from './ChatComposer';
import { ChatMessageItem } from './ChatMessageItem';

const rewardLabel: Record<ChatReward['reason'], string> = {
  first: '첫 대화를 시작했어요',
  restart: '다시 대화를 시작했어요',
  reply: '답장으로 이야기를 이어갔어요',
  exchange: '서로 이야기를 주고받았어요',
};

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
  const update = useCommand();
  const [draft] = useState(createChatDraft);
  const hasDraft = useSyncExternalStore(draft.subscribe, draft.hasText, draft.hasText);
  const [loadedAt] = useState(Date.now);
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const attempt = useRef<{ token: string; text: string; replyId?: string; promptId?: string }>(undefined);
  const [promptId, setPromptId] = useState<string>();
  const [feedback, setFeedback] = useState<string>();
  const [composerHeight, setComposerHeight] = useState(48);
  const [settings, setSettings] = useState(false);
  const list = useRef<FlatList<Message>>(null);
  const activated = Boolean(group.data?.activatedAt);
  const controls = useChatGroupSettings(id, settings, group.data, self.data?.socialMode);
  const { chat, combined, end, earlier, fetchingOlder, olderError, refreshPrivacy, reply, setReply, canLoadEarlier } =
    useGroupChat(id, uid, Boolean(group.data?.id) && !group.data?.introRequired, activated && !group.data?.introRequired);

  if (group.isPending) return <Screen back><Busy /></Screen>;
  if (group.error) return <Screen back><ErrorText error={group.error} retry={() => void group.refetch()} /></Screen>;
  if (!group.data) return <Screen back><Empty title="열 수 없는 그룹이에요" /></Screen>;
  const item = group.data;
  if (item.introRequired) return <RequiredChatIntro room={id} />;
  const remaining = daysLeft(item.deadline, self.data?.now);
  const next = meetings.data?.find((m) => m.groupId === id && ['VOTING', 'FUNDING', 'CONFIRMED'].includes(m.status));
  const summary = <View style={{ gap: 11, paddingBottom: 8 }}>
    <Heading title={item.name} subtitle={item.description} />
    {Boolean(item.intentTitle) && <Badge icon="calendar">{item.intentTitle}</Badge>}
    <Row style={{ flexWrap: 'wrap', gap: 5 }}>
      <Badge icon="users">{groupLabels[item.status]} · {item.memberCount}명</Badge>
      {remaining !== null && !['VERIFIED', 'EXPIRED', 'DISBANDED'].includes(item.status) &&
        <Badge tone="attention" icon="clock">첫 만남까지 {remaining}일</Badge>}
    </Row>
    <T type="small" color={colors.textSecondary}>구성원 · {item.members.map((member) => member.nickname).join(', ')}</T>
    {item.friendGroup ? <>
      <NavRow href="/" title="홈에서 그룹 활동과 멤버 보기" icon="users" />
      <ChatMemberIntroductions room={id} />
    </> : <>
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
    {settings ? <ChatGroupSettings item={item} uid={uid} mode={self.data?.socialMode} controls={controls} update={update} onBlock={refreshPrivacy} />
      : <Empty title={item.status === 'FORMING' ? '친구의 응답을 기다리고 있어요' : '모집이 종료됐어요'} icon="users">
      <T color={colors.textSecondary}>참여 {item.memberCount}명 · 응답 대기 {item.pendingCount}명 · 거절 {item.declinedCount}명</T>
      {item.status === 'FORMING' && <T color={colors.textSecondary}>3명이 모이면 단체 채팅이 열려요.</T>}
    </Empty>}
  </Screen>;

  const composer = item.canChat && <ChatComposer draft={draft} input={input} reply={reply} promptSelected={Boolean(promptId)}
    clearPrompt={() => setPromptId(undefined)} clearReply={() => setReply(undefined)} busy={update.isPending}
    friendGroup={item.friendGroup} feedback={feedback} onResize={setComposerHeight}
    onSend={(text) => {
      if (update.isPending) return;
      const replyId = reply?.id;
      if (item.friendGroup && (attempt.current?.text !== text || attempt.current.replyId !== replyId
        || attempt.current.promptId !== promptId)) {
        attempt.current = { token: randomUUID(), text, replyId, promptId };
      }
      setFeedback(undefined);
      update.mutate({ action: 'send_message', body: { groupId: id, text, replyId, clientId: attempt.current?.token, promptId } }, {
        onSuccess: (result) => {
          attempt.current = undefined;
          if (draft.read() === text) draft.write('');
          setReply((current) => current?.id === replyId ? undefined : current);
          setPromptId((current) => current === promptId ? undefined : current);
          if ('rewards' in result && result.rewards?.length) {
            setFeedback(result.rewards.map(({ reason, delta }) => rewardLabel[reason] + ' +' + delta + 'P').join(' · '));
          }
          list.current?.scrollToEnd({ animated: false });
        },
      });
    }} />;
  return <Screen back scroll={false} dock={composer}>
    <FlatList ref={list} data={combined} keyExtractor={(message) => message.id} keyboardShouldPersistTaps="handled" initialNumToRender={10}
      contentContainerStyle={{
        width: '100%', maxWidth: layout.maxWidth, alignSelf: 'center', paddingHorizontal: layout.gutter,
        paddingTop: 12, paddingBottom: Math.max(insets.bottom, 12) + (composer ? composerHeight + 28 : 22),
      }}
      ListHeaderComponent={<View style={{ gap: 8, paddingBottom: 14 }}>
        {summary}
        <Row><Icon name="message-circle" /><T type="h3" accessibilityRole="header">단체 채팅</T></Row>
        {item.friendGroup && item.canChat && <GroupChatActions room={id} now={self.data ? Date.parse(self.data.now) : loadedAt}
          showStarters={chat.isSuccess && !combined.some((message) => message.kind === 'TEXT') && !hasDraft}
          draft={(value) => { if (!draft.hasText()) draft.write(value); input.current?.focus(); }}
          answer={(prompt) => { setReply(undefined); setPromptId(prompt); input.current?.focus(); }} />}
        {!item.canChat && <T color={colors.textSecondary}>
          지금은 채팅 기록을 읽을 수 있어요. 메시지를 보내려면 활동 중인 구성원 {item.friendGroup ? 2 : 3}명이 필요해요.
        </T>}
        {!end && combined.length >= 60 && <Button label="이전 메시지" variant="ghost" busy={fetchingOlder} disabled={!canLoadEarlier} onPress={() => void earlier()} />}
        <ErrorText error={olderError} />
      </View>}
      ListEmptyComponent={chat.isPending ? <Busy /> : chat.error ? <ErrorText error={chat.error} retry={() => void chat.refetch()} /> :
        <Empty title="아직 메시지가 없어요" icon="message-circle" />}
      renderItem={({ item: message }) => <ChatMessageItem message={message} uid={uid} groupId={id}
        canChat={item.canChat} showActivities={flags.data?.activities} canPropose={!item.friendGroup && item.canChat && self.data?.socialMode === 'E'}
        onReply={(target) => { setPromptId(undefined); setReply(target); input.current?.focus(); }}
        onProfile={item.friendGroup && item.canChat && item.members.some((member) => member.id === message.author)
          ? (member) => router.push({ pathname: '/my-group', params: { member } }) : undefined}
        onReport={(messageId) => router.push({ pathname: '/report', params: { messageId } })} />} />
  </Screen>;
}
