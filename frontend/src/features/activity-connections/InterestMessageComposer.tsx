import { useEffect, useState } from 'react';
import { Avatar } from '@/components/photos';
import { Button, Card, Choice, ErrorText, Field, Heading, NavRow, Row, T } from '@/components/ui';
import { useFriendAction, useFriendWallet } from '@/features/friend-groups/api';
import { observeSocialEngagement, type SocialSource } from '@/lib/product-observation';
import { conversationHref, useActivityConnectionWrite, useIntroductions, useMatchedFriends, type ActivityScope } from './api';

const examples = [
  '취미가 비슷해서 더 친해지고 싶어요!',
  '이야기 나눠 보니 잘 맞는 것 같아요.',
  '다음에도 같이 활동하고 싶어요.',
];

export function InterestMessageComposer({ peer, nickname, photo, scope, context, source, onCancel }: {
  peer: string; nickname: string; photo?: string | null; scope: ActivityScope | 'friend_group' | 'recall';
  context: string; source: SocialSource; onCancel?: () => void;
}) {
  const [draft, setDraft] = useState('');
  const [showExamples, setShowExamples] = useState(false);
  const charged = scope === 'friend_group' || scope === 'recall';
  const wallet = useFriendWallet(charged);
  const inbox = useIntroductions();
  const friends = useMatchedFriends();
  const existing = inbox.data?.find((item) => item.peer === peer && item.state === 'PENDING');
  const matched = friends.data?.find((item) => item.id === peer);
  const groupWrite = useFriendAction();
  const activityWrite = useActivityConnectionWrite();
  const pending = groupWrite.isPending || activityWrite.isPending;
  const sent = groupWrite.isSuccess || activityWrite.isSuccess;
  const cost = charged ? wallet.data?.cost[scope === 'recall' ? 'recall' : 'interest'] : 0;
  const unavailable = inbox.isError || friends.isError || wallet.isError && charged;
  const requests = { pathname: '/social' as const, params: { section: 'requests', request: 'interest' } };

  useEffect(() => { observeSocialEngagement('interest_composer_opened', source); }, [source]);

  function send() {
    if (pending || !draft.trim() || sent || existing || matched || unavailable ||
      cost == null || (charged && (wallet.data?.balance ?? 0) < cost)) return;
    const text = draft.trim();
    if (charged) {
      groupWrite.mutate({ rpc: 'friend_points', action: 'interest', body: { scope, id: context, peer, message: text, source } });
    } else {
      activityWrite.mutate({ action: 'introduce', body: { scope, context, peer, text, source } });
    }
  }

  return <Card>
    <Row>
      <Avatar path={photo} name={nickname} size={48} />
      <Heading title={nickname + '님에게 호감 메시지'} />
    </Row>
    {sent ? <>
      <T accessibilityLiveRegion="polite">호감 메시지를 보냈어요. 상대방이 수락하면 개인 대화가 열려요.</T>
      <NavRow href={requests} title="보낸 호감 메시지 확인" icon="mail" />
    </> : matched ? <>
      <T>이미 1대1로 연결된 친구예요.</T>
      {matched.chatId ? <NavRow href={conversationHref('private', matched.chatId)} title="개인 대화 열기" icon="message-circle" /> : null}
    </> : existing ? <>
      <T>이 상대와 응답을 기다리는 호감 메시지가 있어요.</T>
      <NavRow href={requests} title="호감 메시지 요청 확인" icon="mail" />
    </> : <>
      <Field label="조금 더 친해지고 싶은 이유" value={draft} onChangeText={setDraft} maxLength={160} multiline />
      <Button label={showExamples ? '작성 예시 접기' : '작성 예시 보기'} variant="ghost" compact onPress={() => setShowExamples(!showExamples)} />
      {showExamples && examples.map((example) => <Choice key={example} label={example} active={draft === example} onPress={() => setDraft(example)} />)}
      {cost != null && <T type="small">{cost > 0 ? `필요 ${cost}P · 보유 ${wallet.data?.balance ?? 0}P` : '무료로 보낼 수 있어요.'}</T>}
      <Button label="호감 메시지 보내기" icon="send" busy={pending} disabled={!draft.trim() || unavailable || inbox.isPending ||
        friends.isPending || cost == null || charged && (wallet.data?.balance ?? 0) < cost} onPress={send} />
    </>}
    {onCancel && <Button label={sent ? '돌아가기' : '작성 취소'} variant="ghost" disabled={pending} onPress={onCancel} />}
    <ErrorText error={groupWrite.error ?? activityWrite.error ?? inbox.error ?? friends.error ?? (charged ? wallet.error : undefined)} />
  </Card>;
}
