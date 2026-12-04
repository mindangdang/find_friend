import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { Circle, Text as SvgText } from 'react-native-svg';
import { Badge, Button, Card, Choice, Empty, ErrorText, Field, Heading, NavRow, Row, Screen, Skeleton, T, useColors } from '@/components/ui';
import { activityBudget, useExperienceFlags, useExperienceWrite } from '@/features/activities/api';
import { useGroupExperience, type memorySchema } from '@/features/experiences/api';
import { MemoryPhotos } from '@/features/experiences/MemoryPhotos';
import { SeoulBase } from '@/features/maps/SeoulBase';
import { dateLabel, won } from '@/lib/format';
import type { z } from 'zod';

type Memory = z.infer<typeof memorySchema>;

export default function GroupExperience() {
  const { groupId } = useLocalSearchParams<{ groupId: string }>();
  const flags = useExperienceFlags();
  const enabled = Boolean(groupId && flags.data?.activities);
  const result = useGroupExperience('overview', { groupId }, enabled);
  const next = useGroupExperience('suggestion', { groupId }, enabled && Boolean(flags.data?.meeting_followups));
  const quests = useGroupExperience('quests', { groupId }, enabled && Boolean(flags.data?.group_quests));
  const write = useExperienceWrite('group_experience_write');
  const [view, setView] = useState<'overview' | 'memory' | 'plan'>('overview');
  const [complete, setComplete] = useState('');
  if (flags.error || result.error) return <Screen back><ErrorText error={flags.error ?? result.error} retry={() => void (flags.error ? flags.refetch() : result.refetch())} /></Screen>;
  if (flags.isPending || (enabled && result.isPending)) return <Screen back><Skeleton count={2} /></Screen>;
  if (!result.data) return <Screen back><Empty title="열 수 없는 그룹이에요" /></Screen>;
  const group = result.data;
  return <Screen back pageWidth={660}>
    <Heading title={group.name} subtitle="함께한 시간과 다음 약속" />
    <Row style={{ flexWrap: 'wrap' }}>
      <Choice label="둘러보기" active={view === 'overview'} onPress={() => setView('overview')} />
      {flags.data?.group_memories && <Choice label="추억 지도" active={view === 'memory'} onPress={() => setView('memory')} />}
      {flags.data?.group_planner && <Choice label="모임 준비" active={view === 'plan'} onPress={() => setView('plan')} />}
    </Row>
    {view === 'memory' ? <MemoryMap meetings={group.memoryMeetings} photosEnabled={Boolean(flags.data?.memory_photos)} /> : view === 'plan' ? <Planner groupId={groupId} /> : <>
      <Card><T type="h3">우리 그룹의 만남</T><T>인증 {group.meetings}회 · 공개 장소 {group.places}곳 · 활동 {group.activities}개</T>
        {group.milestones.length > 0 && <Row style={{ flexWrap: 'wrap' }}>{group.milestones.map((label) => <Badge key={label} icon="flag">{label}</Badge>)}</Row>}
        {group.nextMeeting && <NavRow href={{ pathname: '/meeting/[id]', params: { id: group.nextMeeting.id } }}
          title={group.nextMeeting.title} subtitle={dateLabel(group.nextMeeting.startsAt)} icon="calendar" />}
        {flags.data?.availability && <NavRow href={{ pathname: '/availability', params: { groupId } }} title="그룹에 가능 시간 공유" icon="clock" />}
      </Card>
      {group.shared.length > 0 && <Card><T type="h3">함께 보고 있는 놀거리</T>
        {group.shared.map((item) => item.available ?
          <NavRow key={item.id} href={{ pathname: '/activity/[id]', params: { id: item.id } }} title={item.title} icon="compass" /> :
          <T key={item.id}>{item.title} · 이용 종료</T>)}
      </Card>}
      {next.data && <Card><T type="h3">다음에 함께할 활동</T>
        <NavRow href={{ pathname: '/activity/[id]', params: { id: next.data.id } }} title={next.data.title} subtitle={next.data.summary} icon="compass" />
      </Card>}
      <ErrorText error={next.error ?? quests.error ?? write.error} />
      {quests.data?.length ? <Card><T type="h3">이번 달 그룹 퀘스트</T>
        {quests.data.map((quest) => <View key={quest.id} style={{ gap: 7 }}>
          <NavRow href={{ pathname: '/activity/[id]', params: { id: quest.activityId } }} title={quest.title} subtitle={quest.description} icon="flag" />
          {quest.completedAt ? <Badge icon="check">완료</Badge> :
            <Button label={!quest.startedAt ? '이 퀘스트 시작' : complete === quest.id ? '함께 완료했어요' : '완료 표시'}
              variant="secondary" busy={write.isPending} onPress={() => {
                if (quest.startedAt && complete !== quest.id) { setComplete(quest.id); return; }
                write.mutate({ action: quest.startedAt ? 'quest_complete' : 'quest_start',
                  body: { groupId, quest: quest.id, confirmed: Boolean(quest.startedAt) } }, { onSuccess: () => setComplete('') });
              }} />}
        </View>)}
      </Card> : null}
    </>}
  </Screen>;
}

function MemoryMap({ meetings, photosEnabled }: { meetings: Memory[]; photosEnabled: boolean }) {
  const colors = useColors();
  const [selected, setSelected] = useState<string>();
  const active = meetings.find((item) => item.id === selected);
  const pins = [...new Map(meetings.filter(({ lat, lon }) => lat !== null && lon !== null && lat >= 37.42 && lat <= 37.71 && lon >= 126.75 && lon <= 127.19)
    .map((item) => [`${item.lat}:${item.lon}`, item])).values()];
  if (!meetings.length) return <Empty title="인증된 만남이 여기에 쌓여요" icon="map" />;
  return <>
    <Card><T type="h3">추억 지도</T>
      {pins.length ? <>
        <View accessibilityLabel="서울 공개 장소 개략도" style={{ height: 230, borderRadius: 14, overflow: 'hidden', backgroundColor: colors.surfaceSubtle }}>
          <SeoulBase viewBox="0 0 960 740">{pins.map((pin) => {
            // The Seoul outline is a local schematic. Project only curated public venue coordinates.
            const x = ((pin.lon! - 126.75) / 0.44) * 875 + 40;
            const y = ((37.71 - pin.lat!) / 0.29) * 660 + 40;
            return <Circle key={pin.id} cx={x} cy={y} r={25} fill={colors.actionPrimary} stroke={colors.surface} strokeWidth={3} />;
          })}{pins.map((pin, index) => <SvgText key={pin.id} x={((pin.lon! - 126.75) / 0.44) * 875 + 40}
            y={((37.71 - pin.lat!) / 0.29) * 660 + 48} fill={colors.actionForeground} fontSize={23} textAnchor="middle">{index + 1}</SvgText>)}</SeoulBase>
        </View>
        <T type="caption" color={colors.textSecondary}>geoBoundaries · City Population (CC BY 3.0)</T>
        {pins.map((pin, index) => <Button key={pin.id} label={`${index + 1}. ${pin.place}`} variant="ghost" icon="map-pin" onPress={() => setSelected(pin.id)} />)}
      </> : <T color={colors.textSecondary}>지도에 연결된 서울 공개 장소가 없어요. 인증된 만남은 아래에서 볼 수 있어요.</T>}
    </Card>
    {(active ? [active, ...meetings.filter((item) => item.id !== active.id)] : meetings).map((item) => <MemoryEntry key={item.id} item={item} photosEnabled={photosEnabled} />)}
  </>;
}

function MemoryEntry({ item, photosEnabled }: { item: Memory; photosEnabled: boolean }) {
  const [showPhotos, setShowPhotos] = useState(false);
  const [note, setNote] = useState(item.note ?? '');
  const [revisit, setRevisit] = useState(Boolean(item.revisit));
  const write = useExperienceWrite('group_experience_write');
  return <Card>
    <NavRow href={{ pathname: '/meeting/[id]', params: { id: item.id } }} title={item.title} subtitle={dateLabel(item.startsAt)} icon="calendar" />
    {item.place ? <T>{item.place}</T> : null}
    {item.note ? <T>{item.note}</T> : null}
    {item.revisit && <Badge icon="bookmark">다시 가고 싶은 곳</Badge>}
    {photosEnabled && <Button label={showPhotos ? '그룹 사진 접기' : '그룹 사진 보기'} variant="ghost" onPress={() => setShowPhotos(!showPhotos)} />}
    {photosEnabled && showPhotos && <MemoryPhotos meetingId={item.id} />}
    {item.canWrite && <>
      <Field label="그룹에 남길 한 줄 기록" maxLength={300} value={note} onChangeText={setNote} multiline />
      <Choice label="다시 가고 싶어요" active={revisit} onPress={() => setRevisit(!revisit)} />
      <Button label="공동 기록 저장" variant="secondary" disabled={!note.trim()} busy={write.isPending} onPress={() =>
        write.mutate({ action: 'memory_save', body: { meetingId: item.id, note, revisit } })} />
      {item.note ? <Button label="내 기록 삭제" variant="ghost" busy={write.isPending} onPress={() =>
        write.mutate({ action: 'memory_delete', body: { meetingId: item.id } }, { onSuccess: () => { setNote(''); setRevisit(false); } })} /> : null}
      <ErrorText error={write.error} />
    </>}
  </Card>;
}

function Planner({ groupId }: { groupId: string }) {
  const [activityId, setActivityId] = useState<string>();
  const result = useGroupExperience('planner', { groupId, activityId });
  const write = useExperienceWrite('group_experience_write');
  if (result.error) return <ErrorText error={result.error} retry={() => void result.refetch()} />;
  if (!result.data) return <Skeleton />;
  const data = result.data;
  const choice = data.activities.find((item) => item.id === activityId);
  return <>
    <Card><T type="h3">겹치는 시간</T>
      {data.windows.length ? data.windows.map((slot) => <T key={slot.startsAt}>{dateLabel(slot.startsAt)} ~ {dateLabel(slot.endsAt)}
        {slot.budget !== null ? ` · 1인 ${won(slot.budget)} 이하` : ''}</T>) :
        <T>세 명 이상이 공유한 시간이 겹치면 표시돼요.</T>}
      <NavRow href={{ pathname: '/availability', params: { groupId } }} title="내 가능 시간 공유" icon="clock" />
    </Card>
    <Card><T type="h3">활동과 준비</T>
      {activityId ? <Button label="다른 활동 보기" variant="ghost" onPress={() => setActivityId(undefined)} /> :
        data.activities.map((item) => <Button key={item.id} label={`${item.title} · ${activityBudget(item)}`} variant="secondary"
          onPress={() => setActivityId(item.id)} />)}
      {choice && <>
        <NavRow href={{ pathname: '/activity/[id]', params: { id: choice.id } }} title={choice.title} icon="compass" />
        {choice.supplies.length > 0 && <T>준비물 · {choice.supplies.join(', ')}</T>}
        {choice.roles.map((role) => {
          const assigned = data.roles.find((item) => item.role === role);
          return <Row key={role} style={{ flexWrap: 'wrap', justifyContent: 'space-between' }}>
            <T>{role}{assigned ? ` · ${assigned.name}` : ''}</T>
            {(!assigned || assigned.mine) && <Button label={assigned ? '역할 내려놓기' : '내가 맡기'} variant="ghost" busy={write.isPending}
              onPress={() => write.mutate({ action: assigned ? 'role_release' : 'role_claim', body: { groupId, activityId, role } })} />}
          </Row>;
        })}
        {choice.hasPublicPlace && <Button label="일정 후보로 약속 제안" variant="secondary" icon="calendar" onPress={() => router.push({
          pathname: '/propose', params: { groupId, activity: choice.id, suggestedAt: data.windows[0]?.startsAt },
        })} />}
      </>}
      <ErrorText error={write.error} />
    </Card>
  </>;
}
