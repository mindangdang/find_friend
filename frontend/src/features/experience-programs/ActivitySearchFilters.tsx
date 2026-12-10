import { useState } from 'react';
import { Button, Card, Choice, Field, Row, T } from '@/components/ui';
import { activitySlots, slotLabels } from './availability';
import { initialFilters, validSearchDates, type ActivityFilters } from './activity-search';

const sizes = { all: '전체', small: '소규모', large: '대규모' } as const;
const sorts = { default: '기본 순서', date: '일정 빠른 순', price: '참가비 낮은 순' } as const;
const fields = { kind: '활동 종류', date: '날짜', region: '활동지역', max: '가격', more: '필터' } as const;
const wrap = { flexWrap: 'wrap', gap: 8 } as const;

export function ActivitySearchFilters({ value, onChange, distance, canSave, showSort = true }: {
  value: ActivityFilters; onChange: (value: ActivityFilters) => void; distance: boolean; canSave: boolean; showSort?: boolean;
}) {
  const [open, setOpen] = useState<keyof typeof fields>();
  const update = (partial: Partial<ActivityFilters>) => onChange({ ...value, ...partial });
  const selected = { kind: Boolean(value.kind), date: Boolean(value.from || value.to || value.slot !== 'ANY'),
    region: Boolean(value.region), max: Boolean(value.max), more: Boolean(value.nearby || value.saved || value.available || value.beginner) };
  const label = (key: keyof typeof fields) => fields[key] + (selected[key] && open !== key ? ' 적용됨' : '');

  return <>
    <Field label="어떤 활동을 찾고 있나요?" value={value.q} onChangeText={(q) => update({ q })} maxLength={120} returnKeyType="search" />
    <Row style={wrap}>
      {(Object.keys(sizes) as (keyof typeof sizes)[]).map((size) =>
        <Choice key={size} label={sizes[size]} active={value.size === size} onPress={() => update({ size })} />)}
    </Row>
    <Row style={wrap}>
      {(Object.keys(fields) as (keyof typeof fields)[]).map((field) =>
        <Choice key={field} label={label(field)} active={open === field}
          onPress={() => setOpen(open === field ? undefined : field)} />)}
    </Row>
    {open && <Card>
      {open === 'kind' && <Field label="종류 또는 관심사" value={value.kind} maxLength={60} onChangeText={(kind) => update({ kind })} />}
      {open === 'date' && <>
        <Field label="시작 날짜 (YYYY-MM-DD)" value={value.from} maxLength={10} onChangeText={(from) => update({ from })} />
        <Field label="마지막 날짜 (YYYY-MM-DD)" value={value.to} maxLength={10} onChangeText={(to) => update({ to })} />
        {!validSearchDates(value) && <T type="small" accessibilityLiveRegion="polite">날짜 형식과 시작·종료 순서를 확인해 주세요.</T>}
        <Row style={wrap}>{activitySlots.map((slot) => <Choice key={slot} label={slotLabels[slot]} active={value.slot === slot}
          onPress={() => update({ slot })} />)}</Row>
      </>}
      {open === 'region' && <Field label="활동지역 이름" value={value.region} maxLength={60} onChangeText={(region) => update({ region })} />}
      {open === 'max' && <>
        <Row style={wrap}>
          <Choice label="가격 상관없음" active={!value.max} onPress={() => update({ max: '' })} />
          <Choice label="무료" active={value.max === '0'} onPress={() => update({ max: '0' })} />
        </Row>
        <Field label="최대 참가비 (원)" value={value.max} onChangeText={(max) => update({ max: max.replace(/\D/g, '') })}
          keyboardType="number-pad" maxLength={8} />
      </>}
      {open === 'more' && <>
        <Row style={wrap}>
          <Choice label="모집 중" active={value.available} onPress={() => update({ available: !value.available })} />
          <Choice label="입문 가능" active={value.beginner} onPress={() => update({ beginner: !value.beginner })} />
          {canSave && <Choice label="저장한 활동" active={value.saved} onPress={() => update({ saved: !value.saved })} />}
        </Row>
        {(distance || Boolean(value.nearby)) && <Field label="최대 직선 거리 (km)" value={value.nearby} maxLength={3}
          keyboardType="number-pad" onChangeText={(nearby) => update({ nearby: nearby.replace(/\D/g, '') })} />}
      </>}
      <Button label="필터 닫기" compact variant="ghost" onPress={() => setOpen(undefined)} />
    </Card>}
    <Row style={wrap}>
      {showSort && (Object.keys(sorts) as (keyof typeof sorts)[]).map((sort) => <Choice key={sort}
        label={sorts[sort]} active={value.sort === sort} onPress={() => update({ sort })} />)}
      {(Boolean(value.q) || value.size !== 'all' || Object.values(selected).some(Boolean)) &&
        <Button label="검색 조건 초기화" variant="ghost" compact onPress={() => onChange(initialFilters())} />}
    </Row>
  </>;
}
