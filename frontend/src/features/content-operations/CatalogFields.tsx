import { Choice, Row } from '@/components/ui';
import type { ManagedCatalog } from './catalogApi';

export const validId = (id: string) => /^[a-z][a-z0-9-]{1,39}$/.test(id);

export function Categories({ categories, category, setCategory, optional }: {
  categories: ManagedCatalog['categories']; category?: string; setCategory: (value: string) => void; optional?: boolean;
}) {
  return <Row style={{ flexWrap: 'wrap' }}>
    {optional && <Choice label="전체 분류" active={!category} onPress={() => setCategory('')} />}
    {categories.map((entry) => <Choice key={entry.id} label={entry.label} active={category === entry.id} onPress={() => setCategory(entry.id)} />)}
  </Row>;
}

export function StatusChoice({ active, setActive }: { active: boolean; setActive: (value: boolean) => void }) {
  return <Row style={{ flexWrap: 'wrap' }}>
    <Choice label="활성" active={active} onPress={() => setActive(true)} />
    <Choice label="비활성" active={!active} onPress={() => setActive(false)} />
  </Row>;
}
