import { Choice, Field, Row, T } from '@/components/ui';
import { activityFrequencies, activitySlots, budgetLabel, frequencyLabels, slotLabels, type ActivityFrequency,
  type ActivitySlot } from '@/features/experience-programs/availability';

const wrap = { flexWrap: 'wrap', gap: 8 } as const;
const presetBudgets = [0, 10_000, 20_000];
export function budgetValue(input: string) {
  const digits = input.replaceAll(',', '').trim();
  return /^\d+$/u.test(digits) && Number(digits) <= 2_000_000 ? Number(digits) : undefined;
}

export function PlanningFilters({ area, setArea, home, budget, input, setInput, slot, setSlot, frequency, setFrequency,
  short, setShort }: {
  area: string; setArea: (value: string) => void; home?: string | null;
  budget?: number; input: string; setInput: (value: string) => void;
  slot: ActivitySlot; setSlot: (value: ActivitySlot) => void;
  frequency: ActivityFrequency; setFrequency: (value: ActivityFrequency) => void;
  short: boolean; setShort: (value: boolean) => void;
}) {
  return <>
    <Field label="생활권 (구·동)" placeholder={home ?? '예. 마포구'} value={area} maxLength={30} onChangeText={setArea} />
    {home && <Row style={wrap}><Choice compact label="내 생활권" active={area === home} onPress={() => setArea(area === home ? '' : home)} /></Row>}
    <Row style={wrap}>{presetBudgets.map((value) => <Choice compact key={value} label={budgetLabel(value)} active={budget === value}
      onPress={() => setInput(budget === value ? '' : String(value))} />)}</Row>
    <Field label="최대 참가비 (원)" value={input} onChangeText={setInput} keyboardType="number-pad" maxLength={9} />
    {Boolean(input.trim()) && budgetValue(input) === undefined && <T type="small" accessibilityLiveRegion="polite">0원부터 2,000,000원까지 입력해 주세요.</T>}
    <Row style={wrap}>{activitySlots.map((value) => <Choice compact key={value} label={slotLabels[value]} active={slot === value}
      onPress={() => setSlot(value)} />)}</Row>
    <Row style={wrap}>{activityFrequencies.map((value) => <Choice compact key={value} label={frequencyLabels[value]} active={frequency === value}
      onPress={() => setFrequency(value)} />)}
      <Choice compact label="90분 이하" active={short} onPress={() => setShort(!short)} />
    </Row>
  </>;
}
