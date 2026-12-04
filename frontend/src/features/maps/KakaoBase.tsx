export type MapPoint = { x: number; y: number };
export type MapControl = { action: 'in' | 'out' | 'reset' };
export type KakaoBaseProps = { onPositions: (points: MapPoint[]) => void; control: MapControl | null };

export function KakaoBase(_props: KakaoBaseProps) {
  return null;
}
