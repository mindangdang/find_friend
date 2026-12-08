import { supabase } from '@/infrastructure/supabase/client';

export function observeDiscoverySearch() {
  void supabase.rpc('product_observation', { action: 'search' }).then(() => undefined, () => undefined);
}

export function observeProgramDetail(cohort: string, shared: boolean) {
  void supabase.rpc('product_observation', { action: 'detail', body: { cohort, source: shared ? 'share' : 'browse' } })
    .then(() => undefined, () => undefined);
}
