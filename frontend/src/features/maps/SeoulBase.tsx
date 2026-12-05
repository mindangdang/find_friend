import { memo, type ReactNode } from 'react';
import Svg, { Line, Path, Rect, Text as SvgText } from 'react-native-svg';
import { useColors } from '@/components/ui';
import { districts } from '@/features/discovery/seoul-boundaries';

const outlines = Array.from({ length: 10 }, (_, i) => i * 100);
export const SeoulBase = memo(function SeoulBase({ viewBox, children }: { viewBox: string; children?: ReactNode }) {
  const colors = useColors();
  return <Svg aria-hidden pointerEvents="none" width="100%" height="100%" viewBox={viewBox}>
    <Rect x={0} y={0} width={960} height={740} fill={colors.mapBackground} />
    {outlines.map((coord) => <Line key={coord} x1={coord} y1={0} x2={coord} y2={740} stroke={colors.border} opacity={0.42} />)}
    {outlines.map((coord) => <Line key={coord} x1={0} y1={coord} x2={960} y2={coord} stroke={colors.border} opacity={0.42} />)}
    {districts.map(({ name, path }) => <Path key={name} d={path} stroke={colors.mapBorder} strokeWidth={1.9} fill={colors.mapLand} />)}
    {districts.map(({ name, x, y }) =>
      <SvgText key={name} x={x} y={y} fill={colors.textSecondary} fontSize={18} textAnchor="middle">{name}</SvgText>)}
    {children}
  </Svg>;
});
