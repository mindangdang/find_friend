import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { PanResponder, Pressable, StyleSheet, View, type GestureResponderEvent, type PanResponderGestureState } from 'react-native';
import Svg, { Circle, Line, Path, Text as SvgText } from 'react-native-svg';
import { Avatar } from '@/components/photos';
import { Icon, IconButton, Row, T, useColors } from '@/components/ui';
import { GlassSurface } from '@/components/glass';
import type { Person } from '@/lib/types';
import { districts } from './seoul-boundaries';
import { mapCenter, markersFor } from './model';

const outlines = Array.from({ length: 10 }, (_, i) => i * 100);
const zooms = [1, 1.55, 2.3] as const;

const BaseMap = memo(function BaseMap({ viewBox }: { viewBox: string }) {
  const colors = useColors();
  return <Svg aria-hidden pointerEvents="none" width="100%" height="100%" viewBox={viewBox}>
    {outlines.map((coord) => <Line key={coord} x1={coord} y1={0} x2={coord} y2={740} stroke={colors.border} opacity={0.42} />)}
    {outlines.map((coord) => <Line key={coord} x1={0} y1={coord} x2={960} y2={coord} stroke={colors.border} opacity={0.42} />)}
    {districts.map(({ name, path }) => <Path key={name} d={path} stroke={colors.borderStrong} strokeWidth={1.9} fill={colors.surfaceElevated} />)}
    {districts.map(({ name, x, y }) =>
      <SvgText key={name} x={x} y={y} fill={colors.textSecondary} fontSize={18} textAnchor="middle">{name}</SvgText>)}
    <Circle cx={365} cy={546} r={3} fill={colors.borderStrong} />
  </Svg>;
});

type Props = { all: Person[]; people: Person[]; selected: Person[]; onMarker: (friends: Person[], name: string) => void };

export function AreaMap({ all, people, selected, onMarker }: Props) {
  const colors = useColors();
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [zoom, setZoom] = useState(0);
  const [center, setCenter] = useState(mapCenter);
  const origin = useRef(mapCenter);
  const currentCenter = useRef(mapCenter);
  useLayoutEffect(() => { currentCenter.current = center; }, [center]);
  const scale = Math.min(size.width / 960, size.height / 730) * zooms[zoom];
  const viewBox = scale ? [center.x - size.width / scale / 2, center.y - size.height / scale / 2, size.width / scale, size.height / scale].join(' ') : '0 0 960 730';
  const markers = useMemo(() => markersFor(all, people, scale), [all, people, scale]);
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

  return <View style={[styles.board, { borderColor: colors.border, backgroundColor: colors.surfaceSubtle }]}
    onLayout={({ nativeEvent }) => setSize({ width: nativeEvent.layout.width, height: nativeEvent.layout.height })}>
    <View style={StyleSheet.absoluteFill} {...pan.panHandlers}>
      <BaseMap viewBox={viewBox} />
      {scale > 0 && markers.map((marker) => {
        const x = size.width / 2 + (marker.x - center.x) * scale;
        const y = size.height / 2 + (marker.y - center.y) * scale;
        if (x < 30 || y < 32 || x > size.width - 26 || y > size.height - 31) return null;
        const single = marker.people.length === 1 ? marker.people[0] : null;
        const active = marker.people.some(({ id }) => selected.some((person) => person.id === id));
        return <Pressable key={marker.x + ':' + marker.y} accessibilityRole="button"
          accessibilityLabel={single ? `${single.nickname}, ${marker.name}에서 보기` : `${marker.name}, 친구 ${marker.people.length}명 보기`}
          accessibilityState={{ selected: active }} onPress={() => onMarker(marker.people, marker.name)}
          style={[styles.marker, { left: x - 24, top: y - 24, borderColor: active ? colors.actionPrimary : colors.borderStrong,
            borderWidth: active ? 3 : 1, backgroundColor: active && !single ? colors.actionPrimary : colors.surface }]}>
          {single ? <Avatar name={single.nickname} path={single.photo} size={34} /> :
            <T type="h3" color={active ? colors.actionForeground : colors.textPrimary}>{marker.people.length}</T>}
          {active && <View style={[styles.check, { backgroundColor: colors.actionPrimary, borderColor: colors.surface }]}>
            <Icon name="check" size={11} color={colors.actionForeground} />
          </View>}
        </Pressable>;
      })}
    </View>
    <View pointerEvents="none" style={[styles.label, { backgroundColor: colors.surface, borderColor: colors.border }]}>
      <T type="caption" style={{ fontWeight: '800' }}>서울 생활권 지도</T>
      <T type="caption" color={colors.textSecondary}>행정구역 경계 · 개략도</T>
    </View>
    <GlassSurface radius={16} style={styles.controls}>
      <IconButton name="plus" label="지도 확대" onPress={() => setZoom(Math.min(zoom + 1, zooms.length - 1))} />
      <IconButton name="minus" label="지도 축소" onPress={() => { setZoom(Math.max(zoom - 1, 0)); if (zoom <= 1) setCenter(mapCenter); }} />
      <IconButton name="crosshair" label="지도 처음 위치" onPress={() => { setZoom(0); setCenter(mapCenter); }} />
    </GlassSurface>
    <Row pointerEvents="none" style={[styles.credit, { backgroundColor: colors.surface }]}>
      <T type="caption" color={colors.textSecondary}>geoBoundaries · City Population (CC BY 3.0)</T>
    </Row>
  </View>;
}

const styles = StyleSheet.create({
  board: { minHeight: 385, width: '100%', borderRadius: 22, borderWidth: 1, flex: 1, overflow: 'hidden' },
  label: { position: 'absolute', top: 12, left: 12, paddingHorizontal: 9, paddingVertical: 6, borderRadius: 9, borderWidth: 1 },
  credit: { position: 'absolute', bottom: 9, left: 9, borderRadius: 6, paddingHorizontal: 5 },
  controls: { position: 'absolute', right: 10, bottom: 38, padding: 2 },
  marker: { position: 'absolute', width: 48, height: 48, borderRadius: 24, justifyContent: 'center', alignItems: 'center',
    boxShadow: '0 3px 12px rgba(0,0,0,0.20)' },
  check: { position: 'absolute', bottom: -4, right: -5, borderRadius: 10, height: 18, width: 18, borderWidth: 1,
    alignItems: 'center', justifyContent: 'center' },
});
