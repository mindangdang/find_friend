import { router } from 'expo-router';
import { useEffect, useRef } from 'react';
import { Busy, Heading, Screen } from '@/components/ui';
import { finishOAuth } from './oauth';

export function OAuthCallback() {
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void finishOAuth().then(({ params, failed }) => {
      const retry = failed ? { oauthError: '1' } : {};
      router.replace({ pathname: '/onboarding', params: { ...params, ...retry } });
    }, () => router.replace('/onboarding?oauthError=1'));
  }, []);
  return <Screen header={false} pageWidth={565}>
    <Heading title="로그인 확인" />
    <Busy />
  </Screen>;
}
