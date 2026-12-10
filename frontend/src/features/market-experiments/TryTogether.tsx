import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { useMutation } from '@tanstack/react-query';
import { Brand, Button, Card, Choice, Empty, ErrorText, Field, Heading, Icon, Row, Screen, Skeleton, T, useColors } from '@/components/ui';
import { useApp, useData } from '@/lib/api';
import { configured } from '@/lib/config';
import { emptySearch } from '@/features/meeting-intents/contract';
import { openGroupSearch } from '@/features/recruitment/navigation';
import { trackMarketVisit, updateMarketWait, useMarketCatalog, useMarketWait } from './api';
import { marketCell, marketFilters, marketRegions, marketSharePath, marketSlots, type MarketFilters } from './contract';

const steps = [
  { icon: 'search', title: '사람이나 활동을 찾아요', description: '같이 걷거나 커피를 마시는 등 가까운 곳에서 할 활동을 찾아요.' },
  { icon: 'calendar', title: '시간과 장소를 맞춰요', description: '활동과 일정, 참가자를 확인하고 각자 동의하면 약속이 확정돼요.' },
  { icon: 'users', title: '동네에서 만나요', description: '첫 만남은 여러 명이 함께 공개된 장소에서 시작해요.' },
] as const;

const styles = StyleSheet.create({
  section: { gap: 12 },
  page: { gap: 24 },
  wrap: { flexWrap: 'wrap', gap: 8 },
  stepIcon: { width: 38, height: 38, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  stepText: { flexShrink: 1, gap: 3 },
});

export default function TryTogether() {
  const params = useLocalSearchParams();
  const filters = marketFilters(params);
  const colors = useColors();
  const ready = useApp((state) => state.ready);
  const uid = useApp((state) => state.uid);
  const self = useData('self');
  const active = Boolean(self.data?.active);
  const catalog = useMarketCatalog();
  const wait = useMarketWait(active);
  const request = useMutation({ mutationFn: updateMarketWait });
  const [shareResult, setShareResult] = useState<'copied' | 'manual'>();
  const sharePath = marketSharePath(filters);

  useEffect(() => {
    if (!ready || uid) return;
    trackMarketVisit('preview_viewed');
    if (sharePath.includes('?')) trackMarketVisit('preview_filtered');
  }, [ready, sharePath, uid]);

  const campaigns = catalog.data?.campaigns ?? [];
  const activities = [...new Map(campaigns.map(({ activity, label }) => [activity, label])).entries()];
  const regions = [...new Set(campaigns.map(({ region }) => region))];
  const slots = [...new Set(campaigns.map(({ slot }) => slot))];
  const results = catalog.data?.cells.filter((cell) => (!filters.region || filters.region === cell.region)
    && (!filters.activity || filters.activity === cell.activity) && (!filters.slot || filters.slot === cell.slot)) ?? [];
  const selected = marketCell.safeParse(filters).data;
  const availableCampaign = Boolean(selected && campaigns.some((cell) => cell.region === selected.region
    && cell.activity === selected.activity && cell.slot === selected.slot));
  const registered = wait.data?.some((entry) => entry.region === filters.region && entry.activity === filters.activity && entry.slot === filters.slot);
  const shareUrl = Platform.OS === 'web' ? `${globalThis.location?.origin ?? ''}${sharePath}` : undefined;

  function select(next: MarketFilters) {
    trackMarketVisit('preview_filtered');
    setShareResult(undefined);
    router.setParams({ region: next.region ?? '', activity: next.activity ?? '', slot: next.slot ?? '' });
  }

  function continueToMembership() {
    router.push({ pathname: '/onboarding', params: { market: '1', ...filters } });
  }

  async function share() {
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setShareResult('copied');
    } catch {
      setShareResult('manual');
    }
  }

  return <Screen header={false} pageWidth={860}>
    <View style={styles.page}>
      <View style={styles.section}>
        <Brand />
        <Heading title="동네에서 같이 해보기" subtitle="가까운 곳에서 함께할 활동을 살펴보세요. 앱 설치나 가입 없이 모집 현황을 확인할 수 있어요." />
        {!active && <Button label="가입하고 참여하기" icon="arrow-right" onPress={continueToMembership} />}
        {Boolean(shareUrl) && <Button label="공유 링크 복사" icon="link" variant="secondary" onPress={() => void share()} />}
        {shareResult === 'copied' && <T accessibilityLiveRegion="polite">현재 탐색 조건의 링크를 복사했어요.</T>}
        {shareResult === 'manual' && <Field label="공유할 주소" value={shareUrl} editable={false} selectTextOnFocus />}
      </View>

      <View style={styles.section}>
        <Heading title="공개 모집 현황" subtitle="생활권과 활동을 골라 대략적인 시간대와 모집 규모를 살펴보세요." />
        {!configured ? <Empty title="공개 모집 현황을 확인할 수 없어요" icon="wifi-off" />
          : catalog.isPending ? <Skeleton count={2} />
          : catalog.error ? <ErrorText error={catalog.error} retry={() => void catalog.refetch()} />
          : <>
            {campaigns.length > 0 && <Card>
              <T type="h3">생활권</T>
              <Row style={styles.wrap}>
                <Choice label="전체 생활권" active={!filters.region} onPress={() => select({ ...filters, region: undefined })} />
                {regions.map((region) => <Choice key={region} label={marketRegions[region]} active={filters.region === region}
                  onPress={() => select({ ...filters, region })} />)}
              </Row>
              <T type="h3">활동</T>
              <Row style={styles.wrap}>
                <Choice label="모든 활동" active={!filters.activity} onPress={() => select({ ...filters, activity: undefined })} />
                {activities.map(([activity, label]) => <Choice key={activity} label={label} active={filters.activity === activity}
                  onPress={() => select({ ...filters, activity })} />)}
              </Row>
              <T type="h3">시간대</T>
              <Row style={styles.wrap}>
                <Choice label="모든 시간대" active={!filters.slot} onPress={() => select({ ...filters, slot: undefined })} />
                {slots.map((slot) => <Choice key={slot} label={marketSlots[slot]} active={filters.slot === slot}
                  onPress={() => select({ ...filters, slot })} />)}
              </Row>
            </Card>}
            {results.length ? results.map((cell) => <Card key={`${cell.region}:${cell.activity}:${cell.slot}`}>
              <T type="h3">{campaigns.find(({ activity }) => activity === cell.activity)?.label ?? '같이 할 활동'}</T>
              <T color={colors.textSecondary}>{marketRegions[cell.region]} · {marketSlots[cell.slot]}</T>
              <T color={colors.textSecondary}>신청 가능한 공개 모집 {cell.band}건</T>
              {(!selected || selected.region !== cell.region || selected.slot !== cell.slot || selected.activity !== cell.activity) &&
                <Button label="이 조건으로 보기" variant="secondary" onPress={() => select(cell)} />}
              {active && <Button label="이 활동의 공개 모집 보기" icon="arrow-right" variant="secondary"
                onPress={() => openGroupSearch({ ...emptySearch(), activities: [{ id: cell.activity }] })} />}
            </Card>) : <Empty title="지금 공개할 수 있는 모집 정보가 없어요" icon="calendar">
              <T color={colors.textSecondary}>아직 공개 모집이 시작되지 않았거나 개인정보를 보호하기 위해 집계를 숨겼어요.</T>
            </Empty>}
            {availableCampaign && selected && <Card>
              <T type="h3">이 조건에서 다시 찾아보기</T>
              <T color={colors.textSecondary}>희망 활동을 등록하면 운영팀이 조건에 맞는 공개 모집을 찾아봐요.</T>
              {active ? <>
                <Button label={registered ? '희망 활동 등록 완료' : '희망 활동 등록'} icon="calendar"
                  disabled={registered || wait.isPending || wait.isError}
                  busy={request.isPending} onPress={() => request.mutate({ cell: selected })} />
                <ErrorText error={wait.error ?? request.error} retry={wait.error ? () => void wait.refetch() : undefined} />
              </> : <Button label="가입하고 희망 활동 등록하기" icon="arrow-right" onPress={continueToMembership} />}
            </Card>}
          </>}
        {active && Boolean(wait.data?.length) && <View style={styles.section}>
          <T type="h2">내 희망 활동</T>
          {wait.data?.map((entry) => <Card key={entry.id}>
            <T type="h3">{activities.find(([id]) => id === entry.activity)?.[1] ?? '등록한 활동'}</T>
            <T color={colors.textSecondary}>{marketRegions[entry.region]} · {marketSlots[entry.slot]}</T>
            <T color={colors.textSecondary}>{entry.status === 'READY' ? '조건에 맞는 공개 모집을 찾았어요. 신청하려면 상세 조건을 확인해 주세요.' : '조건에 맞는 공개 모집을 찾고 있어요.'}</T>
            {entry.status === 'READY' && <Button label="공개 모집 둘러보기" icon="arrow-right" onPress={() => openGroupSearch({ ...emptySearch(), activities: [{ id: entry.activity }] })} />}
            <Button label="희망 활동 취소" variant="ghost" disabled={request.isPending} onPress={() => request.mutate({ id: entry.id })} />
          </Card>)}
        </View>}
      </View>

      <View style={styles.section}>
        <Heading title="Find Friend에서 약속 잡기" />
        <Card style={{ gap: 16 }}>
          {steps.map(({ icon, title, description }) => <Row key={title} style={{ alignItems: 'flex-start', gap: 12 }}>
            <View style={[styles.stepIcon, { backgroundColor: colors.surfaceSubtle }]}><Icon name={icon} color={colors.actionPrimary} /></View>
            <View style={styles.stepText}><T type="h3">{title}</T><T color={colors.textSecondary}>{description}</T></View>
          </Row>)}
        </Card>
      </View>

      <Card>
        <T type="h3">이용 비용</T>
        <T color={colors.textSecondary}>사람과 활동 탐색, 제안, 신청, 약속 조율, 안전 기능은 무료예요. 식사나 입장 등 활동 자체에 드는 비용은 참여 전에 확인할 수 있어요.</T>
      </Card>
      <Card>
        <T type="h3">안전한 만남</T>
        <T color={colors.textSecondary}>만 19세 이상부터 참여할 수 있어요. 가입 시 본인과 프로필 사진 인증을 거쳐요. 생활권 정보만 공개하며, 차단과 신고 기능을 무료로 이용할 수 있어요.</T>
      </Card>
      {active && <Button label="발견으로 이동" icon="arrow-right" variant="secondary" onPress={() => router.replace('/')} />}
    </View>
  </Screen>;
}
