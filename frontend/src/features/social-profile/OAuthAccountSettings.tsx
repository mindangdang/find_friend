import { useMutation, useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { Button, Card, ErrorText, T } from '@/components/ui';
import { supabase } from '@/lib/api';
import { externalBrowserNeeded, hasRecentProviderCheck, oauthAvailable, oauthLabels, oauthLinking, oauthProviders, startOAuth, type OAuthProvider } from './oauth';

export function OAuthAccountSettings({ uid }: { uid: string }) {
  const enabled = oauthLinking && oauthAvailable() && !externalBrowserNeeded();
  const accounts = useQuery({
    queryKey: [uid, 'linked_oauth'], enabled, gcTime: 0,
    queryFn: async () => {
      const { data, error } = await supabase.auth.getUserIdentities();
      if (error) throw new Error('연결된 로그인 수단을 가져오지 못했어요.');
      return z.array(z.string()).parse(data.identities.map((item) => item.provider));
    },
  });
  const start = useMutation({
    mutationFn: ({ provider, purpose }: { provider: OAuthProvider; purpose: 'link' | 'reauthenticate' }) =>
      startOAuth(provider, {}, { uid, purpose }),
  });
  if (!enabled) return null;
  const checked = hasRecentProviderCheck(uid);
  const connected = oauthProviders.filter((provider) => accounts.data?.includes(provider));
  const available = oauthProviders.filter((provider) => accounts.data && !accounts.data.includes(provider));
  return <Card>
    <T type="h3">로그인 수단</T>
    {connected.length > 0 && <T>연결됨 · {connected.map((provider) => oauthLabels[provider]).join(', ')}</T>}
    {available.length > 0 && (checked ? <>
      <T>연결하려는 계정에 직접 로그인해 주세요.</T>
      {available.map((provider) => <Button key={provider} label={oauthLabels[provider] + ' 연결'}
        variant="secondary" busy={start.isPending} onPress={() => start.mutate({ provider, purpose: 'link' })} />)}
    </> : <>
      <T>새 로그인 수단을 연결하기 전에 현재 계정으로 다시 로그인해 주세요.</T>
      {connected.map((provider) => <Button key={provider} label={oauthLabels[provider] + ' 계정 확인'}
        variant="secondary" busy={start.isPending} onPress={() => start.mutate({ provider, purpose: 'reauthenticate' })} />)}
    </>)}
    <ErrorText error={accounts.error ?? start.error} />
  </Card>;
}
