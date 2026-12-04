const allowedOrigin = new URLSearchParams(location.hash.slice(1)).get('parent');
const publicKey = new URLSearchParams(location.hash.slice(1)).get('appkey');
const regionAnchors = [
  [37.568, 126.947], [37.508, 126.898], [37.607, 127.059], [37.502, 127.105],
];

if (allowedOrigin && /^https?:\/\/[^/]+$/.test(allowedOrigin) && publicKey && /^[a-z0-9]+$/i.test(publicKey)) {
  const script = document.createElement('script');
  const url = new URL('https://dapi.kakao.com/v2/maps/sdk.js');
  url.search = new URLSearchParams({ appkey: publicKey, autoload: 'false' });
  script.src = url.href;
  script.onload = () => window.kakao?.maps.load(connect);
  document.head.appendChild(script);
}

function connect() {
  const sdk = window.kakao.maps;
  const center = new sdk.LatLng(37.553, 126.997);
  const map = new sdk.Map(document.getElementById('map'), { center, level: 8 });
  const pins = regionAnchors.map(([lat, lon]) => new sdk.LatLng(lat, lon));
  const postPositions = () => {
    const projection = map.getProjection();
    const points = pins.map((pin) => {
      const point = projection.containerPointFromCoords(pin);
      return { x: point.x, y: point.y };
    });
    window.parent.postMessage({ type: 'dongne-map-positions', points }, allowedOrigin);
  };
  let frame = 0;
  const schedule = () => {
    if (frame) cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => { frame = 0; postPositions(); });
  };
  for (const event of ['bounds_changed', 'idle', 'tilesloaded']) sdk.event.addListener(map, event, schedule);
  new ResizeObserver(() => { map.relayout(); schedule(); }).observe(document.getElementById('map'));
  window.addEventListener('message', (event) => {
    if (event.origin !== allowedOrigin || event.source !== window.parent || event.data?.type !== 'dongne-map-control') return;
    if (event.data.action === 'in') map.setLevel(Math.max(5, map.getLevel() - 1), { animate: false });
    if (event.data.action === 'out') map.setLevel(Math.min(10, map.getLevel() + 1), { animate: false });
    if (event.data.action === 'reset') { map.setCenter(center); map.setLevel(8, { animate: false }); }
  });
  schedule();
}
