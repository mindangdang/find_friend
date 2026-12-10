import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { Button, Card, ErrorText, Field, Row, T, useColors } from '@/components/ui';
import { currentLocation } from '@/lib/location';

export type Coordinates = { lat: number; lon: number };
export type ActivityPosition = Coordinates & { region: string };
export type AddressSearchResult = ActivityPosition & { id: string; address: string };
export interface AddressSearchProvider {
  search(query: string, signal?: AbortSignal): Promise<AddressSearchResult[]>;
  reverseGeocode?(position: Coordinates): Promise<{ region: string }>;
}

const validRegion = /^[가-힣]+( [가-힣]+){0,2}(구|시|군|읍|면|동|도)$/;

export function LocationForm({ onChoose, initialRegion = '', saving, saved, error, provider }: {
  onChoose: (position: ActivityPosition) => void; initialRegion?: string; saving?: boolean;
  saved?: boolean; error?: unknown; provider?: AddressSearchProvider;
}) {
  const colors = useColors();
  const [method, setMethod] = useState<'gps' | 'search'>();
  const [region, setRegion] = useState('');
  const [position, setPosition] = useState<Coordinates>();
  const [locationError, setLocationError] = useState<unknown>();
  const [locating, setLocating] = useState(false);
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState<{ results?: AddressSearchResult[]; error?: unknown; pending?: boolean }>({});
  const searchRequest = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => searchRequest.current?.abort(), []);

  async function locate() {
    setMethod('gps');
    setPosition(undefined);
    setRegion('');
    setLocating(true);
    setLocationError(undefined);
    try {
      const coordinates = await currentLocation();
      if (coordinates.mocked) throw new Error('기기 위치가 시뮬레이션으로 표시돼요. 현재 위치를 다시 확인해 주세요.');
      setPosition(coordinates);
      if (provider?.reverseGeocode) {
        const resolved = await provider.reverseGeocode(coordinates).catch(() => null);
        if (resolved) setRegion(resolved.region);
      }
    } catch (failure) { setLocationError(failure); }
    finally { setLocating(false); }
  }

  async function findAddress() {
    if (!provider || !query.trim()) return;
    searchRequest.current?.abort();
    const request = new AbortController();
    searchRequest.current = request;
    setSearch({ pending: true });
    try {
      const results = await provider.search(query.trim(), request.signal);
      if (!request.signal.aborted) setSearch({ results });
    } catch (failure) {
      if (!request.signal.aborted) setSearch({ error: failure });
    }
  }

  return <Card>
    <View style={{ gap: 4 }}>
      <T type="small" color={colors.textSecondary}>현재 활동지역</T>
      <T type="h3">{initialRegion || '설정한 활동지역이 없어요'}</T>
    </View>
    <T color={colors.textSecondary}>가까운 활동과 그룹을 찾는 데 위치를 사용해요. 다른 사용자에게는 행정구역만 표시돼요.</T>
    <Row style={{ flexWrap: 'wrap' }}>
      <Button variant="secondary" label="현재 위치 사용" icon="map-pin" disabled={saving} busy={locating} onPress={() => {
        searchRequest.current?.abort();
        setSearch({});
        void locate();
      }} />
      <Button variant="secondary" label="주소 검색" icon="search" disabled={saving || locating} onPress={() => {
        setMethod('search'); setPosition(undefined); setRegion('');
      }} />
    </Row>
    {method === 'gps' && !locating && Boolean(position) && <View style={{ gap: 8 }}>
      <T type="small">현재 위치를 확인했어요. 활동할 행정구역을 확인하고 저장해 주세요.</T>
      <Field label="행정구역" placeholder="예: 대전 유성구 궁동" maxLength={30} value={region} onChangeText={setRegion} />
    </View>}
    {method === 'search' && <View style={{ gap: 8 }}>
      {provider ? <>
        <Field label="검색할 주소" maxLength={100} value={query} onChangeText={(value) => {
          searchRequest.current?.abort();
          setSearch({}); setPosition(undefined); setRegion(''); setQuery(value);
        }} />
        <Button label="주소 검색 실행" variant="secondary" busy={search.pending} disabled={!query.trim()} onPress={() => void findAddress()} />
        {search.results?.length === 0 && <T>검색 결과가 없어요. 주소를 확인해 주세요.</T>}
        <ErrorText error={search.error} retry={() => void findAddress()} />
        {search.results?.map((entry) => <Button key={entry.id} label={entry.address} variant="ghost"
          onPress={() => { setPosition(entry); setRegion(entry.region); }} />)}
        {position && <T accessibilityLiveRegion="polite">선택한 활동지역 · {region}</T>}
      </> : <T accessibilityLiveRegion="polite">주소 검색 서비스는 준비 중이에요. 지금은 현재 위치로 활동지역을 설정할 수 있어요.</T>}
    </View>}
    {position && !locating && <Button label="활동지역 저장" icon="check" busy={saving} disabled={!validRegion.test(region.trim())}
      onPress={() => onChoose({ region: region.trim(), lat: position.lat, lon: position.lon })} />}
    <ErrorText error={locationError ?? error} />
    {saved && <T accessibilityLiveRegion="polite">활동지역을 저장했어요.</T>}
  </Card>;
}
