import { router } from 'expo-router';
import { useState } from 'react';
import { Busy, Button, Card, ErrorText, NavRow, Row, T, useColors } from '@/components/ui';
import { useCommand, useData } from '@/lib/api';
import type { Group, Person, SocialMode } from '@/lib/types';
import { GroupPreflight, useGroupPreflight } from './preflight';

export function useChatGroupSettings(id: string, settings: boolean, item: Group | null | undefined, mode?: SocialMode | null) {
  const [leave, setLeave] = useState(false);
  const [candidateOffset, setCandidateOffset] = useState(0);
  const [invitee, setInvitee] = useState<Person>();
  const hasRoom = Boolean(item && !['EXPIRED', 'DISBANDED'].includes(item.status) && item.memberCount + item.pendingCount < 6);
  const canInvite = hasRoom && !item?.friendGroup && mode === 'E';
  const candidates = useData('group_candidates', { id, offset: candidateOffset }, settings && canInvite);
  const preflight = useGroupPreflight(invitee ? [invitee.id] : [], settings && canInvite && Boolean(invitee), id);
  return { leave, setLeave, candidateOffset, setCandidateOffset, invitee, setInvitee, hasRoom, canInvite, candidates, preflight };
}

export function ChatGroupSettings({ item, uid, mode, controls, update, onBlock }: {
  item: Group; uid: string | null; mode?: SocialMode | null; controls: ReturnType<typeof useChatGroupSettings>;
  update: ReturnType<typeof useCommand>; onBlock: () => void;
}) {
  const colors = useColors();
  const id = item.id;
  const { leave, setLeave, candidateOffset, setCandidateOffset, invitee, setInvitee, hasRoom, canInvite, candidates, preflight } = controls;
  const report = (params: { groupId?: string; userId?: string }) => router.push({ pathname: '/report', params });
  return <>
      {!item.friendGroup && !['EXPIRED', 'DISBANDED'].includes(item.status) && <NavRow
        href={{ pathname: '/group-recruitment-settings/[id]', params: { id } }}
        title="모집 설정과 가입 신청" icon="users" />}
      <Card><T type="h3">그룹 구성원</T>
        {item.members.map((member) => <Row key={member.id} style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <T>{member.nickname}{member.id === uid ? ' (나)' : ''}</T>
          {member.id !== uid && <Row>
            <Button label="차단" variant="ghost" compact onPress={() => update.mutate({ action: 'block', body: { userId: member.id } }, { onSuccess: onBlock })} />
            <Button label="신고" variant="ghost" compact onPress={() => report({ userId: member.id })} />
          </Row>}
        </Row>)}
      </Card>
      {hasRoom && !canInvite && mode === 'I' &&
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
  </>;
}
