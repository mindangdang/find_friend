import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Platform, Share } from 'react-native';
import { Button, Busy, Card, Choice, Empty, ErrorText, Heading, NavRow, Row, Screen, T } from '@/components/ui';
import { useApp, useData } from '@/lib/api';
import { pilotOrigin } from '@/lib/config';
import { ActivityConditions, MatchForm } from './MatchForm';
import { hasOpenSocialing, useSocialingDistricts, useSocialingPeers, useSocialingStatus, useSocialingWrite } from './api';
import { activities, purposes, seoulTime, type Conditions, type SocialingUnit } from './contract';

type Mode = 'friend' | 'solo' | 'known';

const statusCopy: Record<SocialingUnit['state'], string> = {
  PENDING: '파트너의 응답을 기다려요',
  ACCEPTED: '파트너와 조건을 확인해 주세요',
  WAITING: '조건이 맞는 친구를 찾고 있어요',
  MATCHED: '매칭 결과를 확인해 주세요',
  DECLINED: '파트너가 이번 초대를 거절했어요',
  CANCELLED: '이번 소셜링이 종료됐어요',
  EXPIRED: '초대 또는 대기 기간이 끝났어요',
};

export function SocialingScreen() {
  const uid = useApp((state) => state.uid);
  return <SocialingContent key={uid} />;
}

function SocialingContent() {
  const { mode } = useLocalSearchParams<{ mode?: Mode }>();
  const self = useData('self').data;
  const status = useSocialingStatus(Boolean(self?.active));
  const districts = useSocialingDistricts(Boolean(self?.active));
  const [startOver, setStartOver] = useState(false);
  const [invite, setInvite] = useState<{ id: string; token: string }>();
  if (!self || status.isPending || districts.isPending) return <Screen back><Busy /></Screen>;
  if (status.error) return <Screen back><ErrorText error={status.error} retry={() => void status.refetch()} /></Screen>;
  if (districts.error) return <Screen back><ErrorText error={districts.error} retry={() => void districts.refetch()} /></Screen>;
  const unit = status.data;
  const showStatus = unit && (!startOver || hasOpenSocialing(unit.state));
  return <Screen pageWidth={565} back>
    {showStatus ? <PartnerStatus key={unit.id} unit={unit} now={Date.parse(self.now)} districts={districts.data} token={invite?.id === unit.id ? invite.token : undefined}
        saveInvite={setInvite} startOver={() => { setStartOver(true); setInvite(undefined); }} />
      : districts.data.length ? <StartSocialing initial={mode} now={Date.parse(self.now)} region={self.region} districts={districts.data} saveInvite={setInvite} />
        : <Empty title="소셜링 장소를 준비하고 있어요"><T>다른 동네 활동은 홈에서 볼 수 있어요.</T></Empty>}
  </Screen>;
}

type SaveInvite = (value: { id: string; token: string }) => void;

function StartSocialing({ initial, now, region, districts, saveInvite }: {
  initial?: Mode; now: number; region?: string | null; districts: Conditions['district'][]; saveInvite: SaveInvite;
}) {
  const [mode, setMode] = useState<Mode>(initial === 'solo' || initial === 'known' ? initial : 'friend');
  const [peer, setPeer] = useState('');
  const [conditions, setConditions] = useState<Conditions>({
    activity: 'boardgame', purpose: 'friend', district: districts.find((district) => region?.includes(district)) ?? districts[0],
  });
  const peers = useSocialingPeers(mode === 'known');
  const write = useSocialingWrite();
  // The response is kept by the screen that manages the draft, even after status changes.
  async function invite() {
    const result = await write.mutateAsync({ action: mode === 'known' ? 'invite_peer' : 'invite',
      body: { ...conditions, ...(mode === 'known' ? { peer } : {}) } });
    if (result.token) saveInvite({ id: result.id, token: result.token });
  }
  return <>
    <Heading title="어떤 방식으로 만날까요?" subtitle="함께할 활동을 골라요. 매칭과 첫 대화는 무료예요." />
    <Row style={{ flexWrap: 'wrap' }}>
      <Choice label="친구와 2:2" active={mode === 'friend'} onPress={() => setMode('friend')} />
      <Choice label="혼자 참여" active={mode === 'solo'} onPress={() => setMode('solo')} />
      <Choice label="아는 사람 초대" active={mode === 'known'} onPress={() => setMode('known')} />
    </Row>
    <ActivityConditions value={conditions} change={setConditions} districts={districts} />
    {mode === 'known' && <Card>
      <T type="h3">함께 갈 사람</T>
      {peers.isPending ? <Busy /> : peers.data?.length ? <Row style={{ flexWrap: 'wrap' }}>
        {peers.data.map(({ id, name }) => <Choice key={id} label={name} active={id === peer} onPress={() => setPeer(id)} />)}
      </Row> : <Empty title="지금 초대할 수 있는 친구가 없어요"><T>친구와 2:2에서 링크를 보낼 수 있어요.</T></Empty>}
      <ErrorText error={peers.error} retry={() => void peers.refetch()} />
    </Card>}
    {mode === 'solo' ? <MatchForm key={conditions.activity} paired={false} now={now} busy={write.isPending} label="매칭 신청"
      submit={(consent) => write.mutate({ action: 'solo', body: { ...conditions, ...consent, version: 1 } })} />
      : <Button label={mode === 'known' ? '파트너 요청 보내기' : '초대 링크 만들기'}
        busy={write.isPending} disabled={mode === 'known' && !peer} onPress={() => void invite().catch(() => undefined)} />}
    <ErrorText error={write.error} />
  </>;
}

function PartnerStatus({ unit, now, districts, startOver, saveInvite, token }: {
  unit: SocialingUnit; now: number; districts: Conditions['district'][]; startOver: () => void; saveInvite: SaveInvite; token?: string;
}) {
  const [editing, setEditing] = useState(false);
  const [conditions, setConditions] = useState<Conditions>(unit);
  const [shared, setShared] = useState(false);
  const [showLink, setShowLink] = useState(false);
  const write = useSocialingWrite();
  const origin = Platform.OS === 'web' ? pilotOrigin ?? globalThis.location?.origin : pilotOrigin;
  const link = token && origin ? new URL('/socialing-invite/' + token, origin).href : undefined;
  const update = (action: 'accept_peer' | 'decline' | 'cancel' | 'revise') => write.mutate({
    action, body: action === 'revise' ? { ...conditions, id: unit.id, version: unit.version } : { id: unit.id },
  }, { onSuccess: () => {
    setEditing(false);
  } });
  async function share() {
    if (!link) return;
    const message = activities[unit.activity] + ' 같이 할 팀을 찾아볼래요?';
    try {
      if (Platform.OS !== 'web') await Share.share({ message: message + '\n' + link });
      else if (globalThis.navigator?.share) await globalThis.navigator.share({ title: message, url: link });
      else if (globalThis.navigator?.clipboard) await globalThis.navigator.clipboard.writeText(link);
      else { setShowLink(true); return; }
      setShared(true);
    } catch { setShowLink(true); }
  }
  return <>
    <Heading title={statusCopy[unit.state]}
      subtitle={activities[unit.activity] + ' · 서울 ' + unit.district + ' · ' + purposes[unit.purpose]} />
    {unit.state === 'PENDING' && <Card>
      {unit.owner ? <>
        {link ? <Button label="초대 링크 공유" onPress={() => void share()} /> : <T>친구가 초대에 응답하면 알려드려요.</T>}
        {!link && unit.linkInvite && Boolean(origin) && <Button label="새 링크 만들기" variant="secondary" busy={write.isPending}
          onPress={() => write.mutate({ action: 'rotate_link', body: { id: unit.id } }, { onSuccess: (result) => {
            if (result.token) saveInvite({ id: result.id, token: result.token });
          } })} />}
        {shared && <T accessibilityLiveRegion="polite">초대 링크를 공유할 수 있어요.</T>}
        {showLink && link ? <T selectable>{link}</T> : null}
      </> : <>
        <Button label="파트너 요청 수락" busy={write.isPending} onPress={() => update('accept_peer')} />
        <Button label="이번 초대 거절" variant="ghost" disabled={write.isPending} onPress={() => update('decline')} />
      </>}
      <T type="small">{seoulTime(unit.expiresAt)}까지 응답할 수 있어요.</T>
    </Card>}
    {unit.state === 'ACCEPTED' && !editing && <>
      {unit.confirmed && <T>{unit.peerConfirmed
        ? '현재 선택에 공통 시간 또는 그룹 구성이 없어요. 조건을 다시 확인해 주세요.'
        : '파트너가 조건을 확인하면 매칭을 시작해요.'}</T>}
      <MatchForm key={unit.version} paired now={now} busy={write.isPending} label={unit.confirmed ? '내 조건 다시 확인' : '내 일정과 조건에 동의'}
        submit={(consent) => write.mutate({ action: 'confirm', body: { ...consent, id: unit.id, version: unit.version } })} />
    </>}
    {unit.state === 'WAITING' && <T>그룹이 준비되면 수락 여부를 확인할 수 있어요.</T>}
    {unit.paired && ['ACCEPTED', 'WAITING'].includes(unit.state) && !editing &&
      <Button label="함께할 활동 조건 변경" variant="secondary" onPress={() => { setConditions(unit); setEditing(true); }} />}
    {editing && <>
      <ActivityConditions value={conditions} change={setConditions} districts={districts} />
      <Button label="새 조건을 함께 확인" busy={write.isPending} disabled={!districts.includes(conditions.district)} onPress={() => update('revise')} />
      <Button label="돌아가기" variant="ghost" onPress={() => setEditing(false)} />
    </>}
    {hasOpenSocialing(unit.state) && (unit.state !== 'PENDING' || unit.owner) &&
      <Button label={unit.state === 'PENDING' ? '초대 철회' : '소셜링 취소'} variant="ghost"
        disabled={write.isPending} onPress={() => update('cancel')} />}
    {unit.state === 'MATCHED' && <NavRow title="내 그룹에서 결과 보기" href="/my-group" icon="users" push />}
    {!hasOpenSocialing(unit.state) && <Button label="새 소셜링 시작" variant="secondary" onPress={startOver} />}
    <NavRow title="홈으로" href="/" icon="home" />
    <ErrorText error={write.error} />
  </>;
}
