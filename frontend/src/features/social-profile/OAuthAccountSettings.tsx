import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { Card, ErrorText, T } from '@/components/ui';
import { supabase } from '@/lib/api';
import { oauthAvailable, oauthLabels, oauthProviders } from './oauth';

export function OAuthAccountSettings({ uid }: { uid: string }) {
  const enabled = oauthAvailable();
  const accounts = useQuery({
    queryKey: [uid, 'linked_oauth'], enabled, gcTime: 0,
    queryFn: async () => {
      const { data, error } = await supabase.auth.getUserIdentities();
      if (error) throw new Error('연결된 로그인 수단을 가져오지 못했어요.');
      return z.array(z.string()).parse(data.identities.map((item) => item.provider));
    },
  });
  if (!enabled) return null;
  const connected = oauthProviders.filter((provider) => accounts.data?.includes(provider));
  if (!connected.length && !accounts.error) return null;
  return <Card>
    <T type="h3">로그인 수단</T>
    {connected.length > 0 && <T>연결됨 · {connected.map((provider) => oauthLabels[provider]).join(', ')}</T>}
    <ErrorText error={accounts.error} />
  </Card>;
}
