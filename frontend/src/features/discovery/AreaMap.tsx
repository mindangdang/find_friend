import { Fragment, useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { PanResponder, Pressable, StyleSheet, View, type GestureResponderEvent, type PanResponderGestureState } from 'react-native';
import { Avatar } from '@/components/photos';
import { Icon, IconButton, Row, T, useColors } from '@/components/ui';
import { GlassSurface } from '@/components/glass';
import { activityLabels } from '@/features/meeting-intents/api';
import type { Person } from '@/lib/types';
import { KakaoBase, type MapControl, type MapPoint } from '@/features/maps/KakaoBase';
import { SeoulBase } from '@/features/maps/SeoulBase';
import { clusterFaces, intentBubbleHeight, intentBubbleWidth, mapCenter, markersFor, placeIntentBubbles } from './model';

const zooms = [1, 1.55, 2.3] as const;


type Props = { people: Person[]; selected: Person[]; onMarker: (friends: Person[], name: string) => void };

export function AreaMap({ people, selected, onMarker }: Props) {
  const colors = useColors();
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [publicPoints, setPublicPoints] = useState<MapPoint[]>();
  const [control, setControl] = useState<MapControl | null>(null);
  const [zoom, setZoom] = useState(0);
  const [center, setCenter] = useState(mapCenter);
  const origin = useRef(mapCenter);
  const currentCenter = useRef(mapCenter);
  useLayoutEffect(() => { currentCenter.current = center; }, [center]);
  const scale = Math.min(size.width / 960, size.height / 730) * zooms[zoom];
  const viewBox = scale ? [center.x - size.width / scale / 2, center.y - size.height / scale / 2, size.width / scale, size.height / scale].join(' ') : '0 0 960 730';
  const markers = useMemo(() => markersFor(people, publicPoints ? 1 : scale, publicPoints), [people, scale, publicPoints]);
  const visibleMarkers = markers.map((marker) => {
    const x = publicPoints ? marker.x : size.width / 2 + (marker.x - center.x) * scale;
    const y = publicPoints ? marker.y : size.height / 2 + (marker.y - center.y) * scale;
    const faces = clusterFaces(marker.people);
    const single = marker.people.length === 1;
    const intensity = faces[0].intent?.intensity ?? 0;
    const height = [56, 60, 66, 76][intensity];
    const storyteller = marker.people.find((person) => person.story);
    return { marker, x, y, width: single ? height : 106, height, faces, single, intensity,
      story: storyteller?.story, storyteller };
  }).filter(({ x, y, width, height }) => x >= width / 2 && y >= height / 2 && x <= size.width - width / 2 && y <= size.height - height / 2);
  const bubbles = placeIntentBubbles(visibleMarkers, size);
  const startPan = useCallback(() => { origin.current = currentCenter.current; }, []);
  const movePan = useCallback((_event: GestureResponderEvent, gesture: PanResponderGestureState) => {
    setCenter({ x: Math.max(190, Math.min(700, origin.current.x - gesture.dx / scale)), y: Math.max(180, Math.min(555, origin.current.y - gesture.dy / scale)) });
  }, [scale]);
  // PanResponder reads the gesture origin from these callbacks after a gesture starts.
  // eslint-disable-next-line react-hooks/refs
  const pan = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponder: (_event, gesture) => zoom > 0 && scale > 0 && Math.abs(gesture.dx) + Math.abs(gesture.dy) > 10,
    onPanResponderGrant: startPan,
    onPanResponderMove: movePan,
  }), [scale, zoom, startPan, movePan]);

  return <View style={[styles.board, { borderColor: colors.border, backgroundColor: colors.mapBackground }]}
    onLayout={({ nativeEvent }) => setSize({ width: nativeEvent.layout.width, height: nativeEvent.layout.height })}>
    <View style={StyleSheet.absoluteFill} {...(publicPoints ? {} : pan.panHandlers)}>
      {!publicPoints && <SeoulBase viewBox={viewBox} />}
      <KakaoBase onPositions={setPublicPoints} control={control} />
      <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
      {scale > 0 && visibleMarkers.map((placement) => {
        const { marker, x, y, width, height: diameter, faces, single, intensity, story, storyteller } = placement;
        const active = marker.people.some(({ id }) => selected.some((person) => person.id === id));
        const [face, ...otherFaces] = faces;
        return <Fragment key={marker.x + ':' + marker.y}><Pressable accessibilityRole="button"
          accessibilityLabel={single ? `${face.nickname}, ${marker.name}에서 보기` : `${marker.name}, 친구 ${marker.people.length}명 보기`}
          accessibilityHint={face.intent ? `${face.nickname} · ${(face.intent.title ?? activityLabels[face.intent.activity])}` : undefined}
          accessibilityState={{ selected: active }} onPress={() => onMarker(marker.people, marker.name)}
          style={[styles.marker, { left: x - width / 2, top: y - diameter / 2, width, height: diameter, borderRadius: diameter / 2,
            borderColor: active || intensity >= 2 ? colors.actionPrimary : colors.borderStrong,
            borderWidth: active ? 3 : intensity >= 2 ? 2 : 1, backgroundColor: colors.surface }]}>
          {otherFaces.map((person, index) =>
            <View key={person.id} style={[styles.clusterFace, {
              left: index === 0 ? 3 : undefined, right: index === 1 ? 3 : undefined,
              backgroundColor: colors.surface, borderColor: colors.borderStrong,
            }]}>
              <Avatar name={person.nickname} path={person.photo} size={33 + (person.intent?.intensity ?? 0) * 3} />
            </View>)}
          <Avatar name={face.nickname} path={face.photo} size={diameter - (single ? 8 : 16)} />
          {bubbles.has(placement) && !story && face.intent && <View pointerEvents="none" style={[styles.bubble, { bottom: '106%', backgroundColor: colors.surface, borderColor: colors.border }]}>
            <T type="caption" numberOfLines={1}>{(face.intent.title ?? activityLabels[face.intent.activity]) + ' 할래요'}</T>
          </View>}
          {!single && <View pointerEvents="none" style={[styles.count, { backgroundColor: colors.surface, borderColor: colors.borderStrong }]}>
            <T type="caption" style={{ fontWeight: '800' }}>{marker.people.length}명</T>
          </View>}
          {active && <View style={[styles.check, { backgroundColor: colors.actionPrimary, borderColor: colors.surface }]}>
            <Icon name="check" size={11} color={colors.actionForeground} />
          </View>}
        </Pressable>{bubbles.has(placement) && story && storyteller && <Pressable accessibilityRole="button"
          accessibilityLabel={`${storyteller.nickname}의 스토리 보기`} accessibilityHint={story.text}
          onPress={() => onMarker([storyteller], marker.name)}
          style={[styles.story, { left: x - intentBubbleWidth / 2, top: y - diameter * 0.56 - 48 }]}>
          <View style={[styles.bubble, { backgroundColor: colors.surface,
            borderColor: story.kind === 'BORED_NOW' ? colors.actionPrimary : colors.border }]}>
            <Row style={{ gap: 3 }}>
              {story.kind !== 'TEXT' && <Icon name={story.kind === 'BORED_NOW' ? 'zap' : 'users'} size={13} />}
              <T type="caption" numberOfLines={1} style={{ flexShrink: 1 }}>{story.text}</T>
            </Row>
          </View>
        </Pressable>}</Fragment>;
      })}
      </View>
    </View>
    <View pointerEvents="none" style={[styles.label, { backgroundColor: colors.surface, borderColor: colors.border }]}>
      <T type="caption" style={{ fontWeight: '800' }}>서울 생활권 지도</T>
      <T type="caption" color={colors.textSecondary}>{publicPoints ? '공개 생활권' : '공개 생활권 · 개략도'}</T>
    </View>
    <GlassSurface radius={16} style={styles.controls}>
      <IconButton name="plus" label="지도 확대" onPress={() => publicPoints ? setControl({ action: 'in' }) : setZoom(Math.min(zoom + 1, zooms.length - 1))} />
      <IconButton name="minus" label="지도 축소" onPress={() => { if (publicPoints) { setControl({ action: 'out' }); return; } setZoom(Math.max(zoom - 1, 0)); if (zoom <= 1) setCenter(mapCenter); }} />
      <IconButton name="crosshair" label="지도 처음 위치" onPress={() => { if (publicPoints) { setControl({ action: 'reset' }); return; } setZoom(0); setCenter(mapCenter); }} />
    </GlassSurface>
    {!publicPoints && <Row pointerEvents="none" style={[styles.credit, { backgroundColor: colors.surface }]}>
      <T type="caption" color={colors.textSecondary}>geoBoundaries · City Population (CC BY 3.0)</T>
    </Row>}
  </View>;
}

const styles = StyleSheet.create({
  board: { minHeight: 385, width: '100%', borderRadius: 22, borderWidth: 1, flex: 1, overflow: 'hidden' },
  label: { position: 'absolute', top: 12, left: 12, paddingHorizontal: 9, paddingVertical: 6, borderRadius: 9, borderWidth: 1 },
  credit: { position: 'absolute', bottom: 9, left: 9, borderRadius: 6, paddingHorizontal: 5 },
  controls: { position: 'absolute', right: 10, bottom: 38, padding: 2 },
  marker: { position: 'absolute', justifyContent: 'center', alignItems: 'center',
    boxShadow: '0 3px 12px rgba(0,0,0,0.20)' },
  clusterFace: { position: 'absolute', borderWidth: 1, padding: 1, borderRadius: 40 },
  story: { position: 'absolute', width: intentBubbleWidth, height: 48, alignItems: 'center', justifyContent: 'flex-end' },
  bubble: { position: 'absolute', width: intentBubbleWidth, height: intentBubbleHeight,
    alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderRadius: 11, paddingHorizontal: 6 },
  count: { position: 'absolute', right: -8, top: -3, paddingHorizontal: 5, borderRadius: 8, borderWidth: 1 },
  check: { position: 'absolute', bottom: -4, right: -5, borderRadius: 10, height: 18, width: 18, borderWidth: 1,
    alignItems: 'center', justifyContent: 'center' },
});
