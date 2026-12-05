import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Badge, Button, Card, Choice, Empty, ErrorText, Field, Row, T, useColors } from '@/components/ui';
import { useExperienceWrite } from '@/features/activities/api';
import { SeoulBase } from '@/features/maps/SeoulBase';
import { activityLabels } from '@/features/meeting-intents/api';
import { dateLabel } from '@/lib/format';
import type { JourneyMemory } from './api';
import { journeyPlaceKey, journeyPlaces } from './journey-places';
import { MemoryPhotos } from './MemoryPhotos';

export function journeyTitle(item: Pick<JourneyMemory, 'title' | 'kind'>) {
  if (item.kind === 'regular') return item.title;
  const key = item.title as keyof typeof activityLabels;
  return Object.hasOwn(activityLabels, key) ? activityLabels[key] : '번개약속';
}

export function JourneyHistory({ meetings, photosEnabled }: { meetings: JourneyMemory[]; photosEnabled: boolean }) {
  const [view, setView] = useState<'timeline' | 'map'>('timeline');
  const [selected, setSelected] = useState<string | null>(null);
  const [mapWidth, setMapWidth] = useState(0);
  const mapHeight = 230;
  const scale = Math.min(mapWidth / 960, mapHeight / 740);
  const colors = useColors();
  const places = journeyPlaces(meetings);
  const active = places.find(({ key }) => key === selected);
  const pins = places.flatMap(({ key, name, point }) => point ? [{ key, name, ...point }] : []);
  if (!meetings.length) return <Empty title="함께한 만남이 여기에 쌓여요" icon="map" />;
  const visible = view === 'map' && active ? active.meetings : meetings;
  return <>
    <Row style={{ flexWrap: 'wrap' }}>
      <Choice label="타임라인" active={view === 'timeline'} onPress={() => setView('timeline')} />
      <Choice label="추억 지도" active={view === 'map'} onPress={() => setView('map')} />
    </Row>
    {meetings.length === 50 && <T type="caption" color={colors.textSecondary}>최근 50개 만남을 보여줘요.</T>}
    {view === 'map' && <Card>
      <T type="h3" accessibilityRole="header">함께 방문한 장소</T>
      {pins.length > 0 && <>
        <View style={{ height: mapHeight, borderRadius: 14, overflow: 'hidden', backgroundColor: colors.surfaceSubtle }}
          onLayout={({ nativeEvent }) => setMapWidth(nativeEvent.layout.width)}>
          <SeoulBase viewBox="0 0 960 740" />
          <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
            {scale > 0 && pins.map((pin, index) => {
              const focused = active?.key === pin.key;
              return <Pressable key={pin.key} accessibilityRole="button" accessibilityLabel={`지도에서 ${pin.name} 보기`}
                accessibilityState={{ selected: focused }} onPress={() => setSelected(pin.key)}
                style={[styles.pin, { left: (mapWidth - 960 * scale) / 2 + pin.x * scale - 24,
                  top: (mapHeight - 740 * scale) / 2 + pin.y * scale - 24 }]}>
                <View style={[styles.pinLabel, { backgroundColor: colors.actionPrimary, borderColor: colors.surface, borderWidth: focused ? 4 : 2 }]}>
                  <T type="caption" color={colors.actionForeground}>{index + 1}</T>
                </View>
              </Pressable>;
            })}
          </View>
        </View>
        <T type="caption" color={colors.textSecondary}>서울 공개 장소 개략도 · geoBoundaries · City Population (CC BY 3.0)</T>
      </>}
      {places.length ? <Row style={{ flexWrap: 'wrap' }}>
        <Choice label="모든 만남" active={!active} onPress={() => setSelected(null)} />
        {places.map((place) => {
          const index = pins.findIndex((pin) => pin.key === place.key);
          return <Choice key={place.key} label={`${index >= 0 ? `${index + 1}. ` : ''}${place.name} · ${place.meetings.length}회`}
            active={place.key === active?.key} onPress={() => setSelected(place.key)} />;
        })}
      </Row> : <T color={colors.textSecondary}>지도에 연결된 공개 장소가 없어요. 아래에서 만남을 확인해 보세요.</T>}
    </Card>}
    {visible.map((item) => <MemoryEntry key={item.id} item={item} photosEnabled={photosEnabled}
      showMap={view === 'timeline' && journeyPlaceKey(item) ? () => {
        setSelected(journeyPlaceKey(item));
        setView('map');
      } : undefined} />)}
  </>;
}

function MemoryEntry({ item, photosEnabled, showMap }: { item: JourneyMemory; photosEnabled: boolean; showMap?: () => void }) {
  const [showPhotos, setShowPhotos] = useState(false);
  const [editing, setEditing] = useState(false);
  const [note, setNote] = useState('');
  const [revisit, setRevisit] = useState(false);
  const write = useExperienceWrite('group_experience_write');
  const regular = item.kind === 'regular';
  return <Card>
    <Row style={{ flexWrap: 'wrap' }}>
      <Badge icon={regular ? 'calendar' : 'zap'}>{regular ? '정규 만남' : '번개약속'}</Badge>
      <Badge icon={regular ? 'check' : 'users'}>{regular ? '참여 확인' : '참여자가 완료 표시'}</Badge>
    </Row>
    <T type="h3" accessibilityRole="header">{journeyTitle(item)}</T>
    <T type="small">{dateLabel(item.startsAt)}</T>
    {item.place ? <T>{item.place}{item.address ? ` · ${item.address}` : ''}</T> : null}
    {showMap && <Button label="지도에서 장소 보기" variant="ghost" icon="map-pin" onPress={showMap} />}
    {item.attendees.length > 0 && <T type="small">{regular ? '실제 참석' : '공개된 참석'} · {item.attendees.map(({ name }) => name).join(', ')}</T>}
    {item.note ? <T>{item.note}</T> : null}
    {item.revisit && <Badge icon="bookmark">다시 가고 싶은 곳</Badge>}
    {regular && photosEnabled && <Button label={showPhotos ? '그룹 사진 접기' : '그룹 사진 보기'} variant="ghost" onPress={() => setShowPhotos(!showPhotos)} />}
    {regular && photosEnabled && showPhotos && <MemoryPhotos meetingId={item.id} />}
    {item.canWrite && (editing ? <>
      <Field label="그룹에 남길 한 줄 기록" maxLength={300} value={note} onChangeText={setNote} multiline />
      <Choice label="다시 가고 싶어요" active={revisit} onPress={() => setRevisit(!revisit)} />
      <Button label="공동 기록 저장" variant="secondary" disabled={!note.trim()} busy={write.isPending} onPress={() =>
        write.mutate({ action: 'memory_save', body: { meetingId: item.id, note, revisit } }, { onSuccess: () => setEditing(false) })} />
      <Button label="작성 취소" variant="ghost" disabled={write.isPending} onPress={() => setEditing(false)} />
    </> : <>
      <Button label={item.note ? '한 줄 기록 수정' : '한 줄 기록 남기기'} variant="ghost" onPress={() => {
        setNote(item.note ?? '');
        setRevisit(Boolean(item.revisit));
        setEditing(true);
      }} />
      {item.note ? <Button label="내 기록 삭제" variant="ghost" busy={write.isPending} onPress={() =>
        write.mutate({ action: 'memory_delete', body: { meetingId: item.id } })} /> : null}
    </>)}
    <ErrorText error={write.error} />
  </Card>;
}

const styles = StyleSheet.create({
  pin: { position: 'absolute', width: 48, height: 48, justifyContent: 'center', alignItems: 'center' },
  pinLabel: { width: 29, height: 29, borderRadius: 15, justifyContent: 'center', alignItems: 'center' },
});
