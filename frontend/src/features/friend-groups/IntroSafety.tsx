import { router } from 'expo-router';
import { useState } from 'react';
import { Button, Card, Choice, ErrorText, Row, T } from '@/components/ui';
import { useCommand } from '@/lib/api';
import { useFriendGroupWrite, type FriendGroup } from './api';

export function IntroSafety({ group, room, allowLeave = true }: { group: FriendGroup; room: string; allowLeave?: boolean }) {
  const command = useCommand();
  const write = useFriendGroupWrite();
  const [open, setOpen] = useState(false);
  const [peer, setPeer] = useState<string>();
  const [withdraw, setWithdraw] = useState(false);
  const [leave, setLeave] = useState(false);
  const member = group.intro.find((item) => item.id === peer);
  const goHome = () => router.replace('/');
  return <Card>
    <Button label="공개 설정과 안전 도움" variant="ghost" onPress={() => setOpen(!open)} />
    {open && <>
      <Row style={{ flexWrap: 'wrap' }}>
        {group.intro.map((item, index) => <Choice key={item.id} label={`소개 카드 ${index + 1}`} active={member?.id === item.id}
          onPress={() => setPeer(item.id)} />)}
      </Row>
      {member && <Row style={{ flexWrap: 'wrap' }}>
        <Button label="그룹원 신고" variant="ghost"
          onPress={() => router.push({ pathname: '/report', params: { userId: member.id } })} />
        <Button label="그룹원 차단" variant="secondary" busy={command.isPending}
          onPress={() => command.mutate({ action: 'block', body: { userId: member.id } })} />
      </Row>}
      <Button label={withdraw ? '공개 철회 및 그룹 나가기 확인' : '공개 동의 철회'} variant={withdraw ? 'danger' : 'ghost'}
        busy={write.isPending} onPress={() => withdraw ? write.mutate({
          action: 'privacy', body: { shareBasics: false, sharePhoto: false, receive: group.prefs?.receive ?? false },
        }, { onSuccess: goHome }) : setWithdraw(true)} />
      {allowLeave && <Button label={leave ? '친구 그룹 나가기 확인' : '친구 그룹 나가기'} variant={leave ? 'danger' : 'ghost'}
        busy={command.isPending} onPress={() => leave ? command.mutate({
          action: 'leave_group', body: { groupId: room },
        }, { onSuccess: goHome }) : setLeave(true)} />}
      {withdraw && <T type="small">공개 동의를 철회하면 이 그룹에서 나가고 새 매칭을 신청할 수 없어요. 이미 확정한 약속과 관계는 보존돼요.</T>}
      <ErrorText error={write.error ?? command.error} />
    </>}
  </Card>;
}
