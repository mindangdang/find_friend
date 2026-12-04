import { useEffect, useMemo, useRef, useState } from 'react';
import { mockMode } from '@/lib/config';
import type { KakaoBaseProps, MapPoint } from './KakaoBase';

function mapUrl() {
  const source = process.env.EXPO_PUBLIC_KAKAO_MAP_ORIGIN;
  const key = process.env.EXPO_PUBLIC_KAKAO_MAP_JS_KEY;
  if (mockMode || !source || !key || typeof window === 'undefined') return;
  try {
    const url = new URL(source);
    if (url.protocol !== 'https:' || url.origin === window.location.origin || url.username || url.password || url.search) return;
    url.hash = new URLSearchParams({ parent: window.location.origin, appkey: key }).toString();
    return url;
  } catch {
    return undefined;
  }
}

function validPoints(points: unknown): points is MapPoint[] {
  return Array.isArray(points) && points.length === 4 && points.every((point) =>
    point && Number.isFinite(point.x) && Number.isFinite(point.y));
}

export function KakaoBase({ onPositions, control }: KakaoBaseProps) {
  const url = useMemo(() => mapUrl(), []);
  const iframe = useRef<HTMLIFrameElement>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!url) return;
    const receive = (event: MessageEvent) => {
      if (event.origin !== url.origin || event.source !== iframe.current?.contentWindow || event.data?.type !== 'dongne-map-positions'
        || !validPoints(event.data.points)) return;
      setReady(true);
      onPositions(event.data.points);
    };
    window.addEventListener('message', receive);
    return () => window.removeEventListener('message', receive);
  }, [url, onPositions]);

  useEffect(() => {
    if (url && ready && control) iframe.current?.contentWindow?.postMessage({ type: 'dongne-map-control', action: control.action }, url.origin);
  }, [url, ready, control]);

  if (!url) return null;
  return <iframe ref={iframe} src={url.href} title="카카오 서울 공개 생활권 지도" tabIndex={ready ? 0 : -1}
    sandbox="allow-scripts allow-same-origin" referrerPolicy="no-referrer"
    style={{ border: 0, position: 'absolute', inset: 0, width: '100%', height: '100%', visibility: ready ? 'visible' : 'hidden',
      filter: 'grayscale(1)' }} />;
}
