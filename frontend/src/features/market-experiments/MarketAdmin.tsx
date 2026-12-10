import { router } from 'expo-router';
import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Badge, Button, Card, Choice, Empty, ErrorText, Field, Heading, Row, Screen, Skeleton, T, useColors } from '@/components/ui';
import { useApp, useData } from '@/lib/api';
import { updateMarketOps, useMarketOps } from './api';
import { marketCell, marketHref, marketRegion, marketRegions, marketSlot, marketSlots, type MarketFilters } from './contract';

export default function MarketAdmin() {
  const colors = useColors();
  const ready = useApp((state) => state.ready);
  const uid = useApp((state) => state.uid);
  const self = useData('self');
  const { access, dashboard } = useMarketOps();
  const [draft, setDraft] = useState<MarketFilters>({});
  const [activitySearch, setActivitySearch] = useState('');
  const [groupId, setGroupId] = useState('');
  const change = useMutation({
    mutationFn: ({ action, body }: { action: Parameters<typeof updateMarketOps>[0]; body: Parameters<typeof updateMarketOps>[1] }) =>
      updateMarketOps(action, body),
  });
  const cell = marketCell.safeParse(draft).data;

  if (!ready || uid && (self.isPending || self.data?.active && access.isPending)) return <Screen back><Skeleton /></Screen>;
  if (self.error || access.error) return <Screen back><ErrorText error={self.error ?? access.error}
    retry={() => void (self.error ? self.refetch() : access.refetch())} /></Screen>;
  if (!uid || !self.data?.active || !access.data) return <Screen back>
    <Empty title="같이 해보기 운영 권한이 필요해요" icon="lock" />
  </Screen>;

  const options = dashboard.data;
  const activities = options?.activities.filter(({ label }) => label.includes(activitySearch.trim())).slice(0, 8) ?? [];
  const campaign = options?.campaigns.find((entry) => entry.region === cell?.region && entry.activity === cell.activity && entry.slot === cell.slot);
  return <Screen back pageWidth={800}>
    <Heading title="같이 해보기 운영" />
    {dashboard.error ? <ErrorText error={dashboard.error} retry={() => void dashboard.refetch()} />
      : !options ? <Skeleton /> : <>
        <Card>
          <T type="h2">공개 모집 조건</T>
          <T color={colors.textSecondary}>웹 미리보기에서 선택할 생활권과 활동, 집중 모집 시간대를 설정해요.</T>
          <Row style={{ flexWrap: 'wrap' }}>
            {marketRegion.options.map((region) => <Choice key={region} label={marketRegions[region]} active={draft.region === region}
              onPress={() => setDraft({ ...draft, region })} />)}
          </Row>
          <Field label="카탈로그 활동 검색" value={activitySearch} onChangeText={setActivitySearch} />
          <Row style={{ flexWrap: 'wrap' }}>
            {activities.map(({ id, label }) => <Choice key={id} label={label} active={draft.activity === id}
              onPress={() => setDraft({ ...draft, activity: id })} />)}
          </Row>
          <Row style={{ flexWrap: 'wrap' }}>
            {marketSlot.options.map((slot) => <Choice key={slot} label={marketSlots[slot]} active={draft.slot === slot}
              onPress={() => setDraft({ ...draft, slot })} />)}
          </Row>
          {cell && <Button label={campaign?.enabled ? '선택한 모집 조건 끄기' : '선택한 모집 조건 열기'} icon="settings"
            busy={change.isPending} onPress={() => change.mutate({ action: 'ops_campaign', body: { ...cell, enabled: !campaign?.enabled } })} />}
          {options.campaigns.map((entry) => <Choice key={`${entry.region}:${entry.activity}:${entry.slot}`}
            label={`${marketRegions[entry.region]} · ${entry.label} · ${marketSlots[entry.slot]} · ${entry.enabled ? '운영 중' : '중지'}`}
            active={campaign === entry} onPress={() => setDraft(entry)} />)}
        </Card>
        {campaign && cell && <Card>
          <T type="h2">공개 모집 집계</T>
          <T color={colors.textSecondary}>선택한 생활권과 활동에서 이미 공개 모집을 진행 중인 모임을 집계에 등록할 수 있어요. 실제 모집 시간대를 확인해 주세요.</T>
          <Field label="공개 모집 모임 ID" autoCapitalize="none" value={groupId} onChangeText={setGroupId} />
          <Row style={{ flexWrap: 'wrap' }}>
            <Button label="집계에 등록" icon="plus" disabled={!groupId.trim()} busy={change.isPending}
              onPress={() => change.mutate({ action: 'ops_supply', body: { ...cell, groupId: groupId.trim() } })} />
            <Button label="집계에서 내리기" variant="secondary" disabled={!groupId.trim()} busy={change.isPending}
              onPress={() => change.mutate({ action: 'ops_unlist', body: { groupId: groupId.trim() } })} />
          </Row>
        </Card>}
        <Card>
          <T type="h2">희망 활동 검토</T>
          <T color={colors.textSecondary}>조건과 신청 자격이 맞는 공개 모집이 있으면 신청자에게 앱 알림을 보내요.</T>
          {!options.queue.length && <T>대기 중인 요청이 없어요.</T>}
          {options.queue.map((entry) => <Row key={entry.id} style={{ flexWrap: 'wrap' }}>
            <T>{marketRegions[entry.region]} · {options.activities.find(({ id }) => id === entry.activity)?.label ?? entry.activity}
              {' · '}{marketSlots[entry.slot]}</T>
            {entry.canReview ? <Button label="모집 찾음 알리기" icon="bell" variant="secondary" busy={change.isPending}
              onPress={() => change.mutate({ action: 'ops_review', body: { id: entry.id } })} />
              : <Badge>조건이 맞는 모집을 찾는 중</Badge>}
          </Row>)}
        </Card>
        {options.canRunExperiment && <Card>
          <T type="h2">발견 경로 비교 실험</T>
          <T color={colors.textSecondary}>실험을 켜면 발견 경로를 세 가지 방식으로 배정해요. 이전에 배정받은 계정은 실험이 다시 시작되어도 같은 방식으로 돌아와요.</T>
          <Button label={options.enabled ? '실험 끄기' : '실험 켜기'} icon="activity" variant="secondary" busy={change.isPending}
            onPress={() => change.mutate({ action: 'ops_experiment', body: { enabled: !options.enabled } })} />
        </Card>}
        <ErrorText error={change.error} />
        <Button label="공개 화면 보기" variant="secondary" icon="external-link" onPress={() => router.push(marketHref())} />
      </>}
  </Screen>;
}
