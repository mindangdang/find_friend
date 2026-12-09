import { useState } from 'react';
import { Button, Card, Choice, ErrorText, Field, Heading, NavRow, Row, T } from '@/components/ui';
import { useIntentCatalog } from '@/features/meeting-intents/api';
import { activitySearchKey, type IntentCatalog } from '@/features/meeting-intents/contract';
import { useApp } from '@/lib/api';
import { ActivityField } from './ProgramFields';
import { demandFrequencies, demandSlots, useDemandUpdate, useMyWishes, useProviderDemand } from './connections-api';
import { money } from './contract';
import { interpretLocalDraft } from './recall';

const slotLabels = { ANY: '시간 상관없음', WEEKEND: '주말', WEEKEND_AM: '주말 오전', WEEKEND_PM: '주말 오후', WEEKDAY_PM: '평일 저녁' };
const frequencyLabels = { ANY: '횟수 상관없음', ONCE: '한 번', RECURRING: '정기 활동' };
type Slot = typeof demandSlots[number];
type Frequency = typeof demandFrequencies[number];

function readWish(text: string, catalog?: IntentCatalog) {
  const key = activitySearchKey(text);
  const activity = catalog?.activities.flatMap((item) => [item.label, ...item.aliases]
    .map((label) => ({ id: item.id, key: activitySearchKey(label) })))
    .filter((item) => item.key.length >= 2 && key.includes(item.key))
    .sort((a, b) => b.key.length - a.key.length)[0]?.id;
  const weekend = /주말|토요일|일요일/u.test(text);
  const slot: Slot = weekend ? (/오전|아침/u.test(text) ? 'WEEKEND_AM' : /오후|저녁/u.test(text) ? 'WEEKEND_PM' : 'WEEKEND')
    : /평일.*(?:저녁|퇴근)|퇴근/u.test(text) ? 'WEEKDAY_PM' : 'ANY';
  const cost = /(?:\d+\s*[~–-]\s*)?(\d+(?:\.\d+)?)\s*(만\s*원|천\s*원|원)/u.exec(text.replaceAll(',', ''));
  const budget = cost && Math.round(Number(cost[1]) * (cost[2].startsWith('만') ? 10000 : cost[2].startsWith('천') ? 1000 : 1));
  const frequency: Frequency = /매주|정기|주\s*[2-7]\s*회/u.test(text) ? 'RECURRING' : /한\s*번|일회성/u.test(text) ? 'ONCE' : 'ANY';
  const beginner = /초보|입문|기초|처음/u.test(text);
  return { activity, slot, budget, frequency, beginner };
}

export function WishForm({ region: initial, suggestedActivity = '' }: { region: string; suggestedActivity?: string }) {
  const uid = useApp((state) => state.uid);
  const [shown, setShown] = useState(false);
  const [text, setText] = useState('');
  const [note, setNote] = useState('');
  const [parsing, setParsing] = useState(false);
  const [activity, setActivity] = useState(suggestedActivity);
  const [region, setRegion] = useState(initial);
  const [slot, setSlot] = useState<Slot>('ANY');
  const [budget, setBudget] = useState('');
  const [frequency, setFrequency] = useState<Frequency>('ANY');
  const [beginner, setBeginner] = useState(false);
  const [nearby, setNearby] = useState(false);
  const catalog = useIntentCatalog(uid ?? undefined);
  const saved = useMyWishes(shown);
  const write = useDemandUpdate();
  const parse = async () => {
    const local = readWish(text, catalog.data);
    const localRegion = /(?:^|\s)([가-힣]{2,10}(?:구|동|시|군))(?=에|에서|\s|$)/u.exec(text)?.[1];
    setParsing(true);
    const draft = !local.activity || !localRegion ? await interpretLocalDraft(text) : undefined;
    const preferred = local.activity ?? draft?.activities.find((item) => 'id' in item)?.id;
    if (preferred) setActivity(preferred);
    if (localRegion || draft?.region) setRegion((localRegion ?? draft?.region) ?? initial);
    setSlot(local.slot);
    setBudget(local.budget !== null ? String(local.budget) : budget);
    setBeginner(local.beginner);
    setFrequency(local.frequency !== 'ANY' ? local.frequency : draft?.frequency === 'weekly' || draft?.frequency === 'several_weekly'
      ? 'RECURRING' : draft?.frequency === 'once' ? 'ONCE' : 'ANY');
    setNote(preferred ? '조건을 확인하고 희망 활동을 저장해 주세요.' : '활동 종류를 아래 목록에서 골라 주세요.');
    setParsing(false);
  };
  return <Card>
    <T type="h3" accessibilityRole="header">하고 싶은 활동이 있나요?</T>
    {!shown ? <Button label="하고 싶은 활동 알려주기" variant="secondary" icon="plus" onPress={() => setShown(true)} /> : <>
      <T type="small">희망 조건을 60일간 익명 집계해요. 실제 모집이 열리면 알림을 받을 수 있어요.</T>
      <Field label="하고 싶은 활동을 한 문장으로" value={text} onChangeText={setText} maxLength={120}
        placeholder="예: 주말 오전 마포구 테니스 입문, 3만원까지" />
      <Button label="문장에서 조건 채우기" variant="ghost" compact busy={parsing} disabled={!text.trim()} onPress={() => void parse()} />
      <ActivityField label="희망 활동" value={activity} onChange={setActivity} />
      <Field label="희망 생활권" value={region} onChangeText={setRegion} maxLength={60} />
      <Field label="회당 최대 예산 (원)" value={budget} onChangeText={setBudget} maxLength={7} keyboardType="number-pad" />
      <Row style={{ flexWrap: 'wrap' }}>{demandSlots.map((item) => <Choice compact key={item} label={slotLabels[item]}
        active={slot === item} onPress={() => setSlot(item)} />)}</Row>
      <Row style={{ flexWrap: 'wrap' }}>{demandFrequencies.map((item) => <Choice compact key={item} label={frequencyLabels[item]}
        active={frequency === item} onPress={() => setFrequency(item)} />)}</Row>
      <Row style={{ flexWrap: 'wrap' }}>
        <Choice compact label="입문 활동 원해요" active={beginner} onPress={() => setBeginner(!beginner)} />
        <Choice compact label="같은 광역 지역까지 가능" active={nearby} onPress={() => setNearby(!nearby)} />
      </Row>
      <Button label="희망 활동 저장" busy={write.isPending}
        disabled={!activity || region.trim().length < 2 || !/^\d+$/.test(budget) || Number(budget) > 2_000_000}
        onPress={() => write.mutate({ action: 'save', body: { activity, region, slot, budget: Number(budget), beginner, nearby, frequency } },
          { onSuccess: () => setNote('희망 활동을 저장했어요.') })} />
      {note ? <T accessibilityLiveRegion="polite">{note}</T> : null}
      {saved.data?.map((wish) => <Row key={wish.activity + ':' + wish.region} style={{ flexWrap: 'wrap' }}>
        <T>{wish.label} · {wish.region} · {slotLabels[wish.slot]} · {money(wish.budget)}까지</T>
        <Button label={wish.label + ' 희망 철회'} variant="ghost" compact busy={write.isPending}
          onPress={() => write.mutate({ action: 'withdraw', body: { activity: wish.activity, region: wish.region } },
            { onSuccess: () => setNote('희망 활동을 철회했어요.') })} />
      </Row>)}
      <ErrorText error={saved.error ?? write.error} />
    </>}
  </Card>;
}

export function ProviderDemand({ partner }: { partner: string }) {
  const demand = useProviderDemand(partner);
  const data = demand.error ? undefined : demand.data;
  return <>
    <Heading title="생활권의 희망 활동" />
    <T type="small">공급자의 생활권에 맞는 익명 희망 인원이에요. 같은 사람이 여러 시간대를 희망할 수 있어요.</T>
    <ErrorText error={demand.error} retry={() => void demand.refetch()} />
    {data?.length === 0 && <T>아직 공개 기준을 충족하는 희망 활동이 없어요.</T>}
    {data?.map((item) => <NavRow key={item.activity + ':' + item.slot} title={item.label + ' 개설 검토'}
      subtitle={slotLabels[item.slot] + ' · 희망 ' + item.count + '명' + (item.beginner ? ' · 입문 희망' : '') + ' · 회당 최대 예산 ' +
        (item.budgetFrom ? money(item.budgetFrom) + '대' : '1만원 미만')} icon="calendar"
      href={{ pathname: '/experience-operations', params: { partner, activity: item.activity } }} />)}
  </>;
}
