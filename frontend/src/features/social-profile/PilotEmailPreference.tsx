import { useMutation, useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { Button, Card, ErrorText, T } from '@/components/ui';
import { rpcOutput } from '@/infrastructure/supabase/rpc';
import { pilotOrigin } from '@/lib/config';
import { confirmed, usePilotAccess } from './pilot-api';

export function PilotEmailPreference({ uid }: { uid: string }) {
  const pilot = usePilotAccess(uid);
  const preferences = useQuery({
    queryKey: [uid, 'pilot_email_preference'], enabled: Boolean(pilotOrigin),
    queryFn: () => rpcOutput('pilot_operations', 'email_preference', {}, z.object({ enabled: z.boolean() })),
  });
  const change = useMutation({
    mutationFn: (enabled: boolean) => rpcOutput('pilot_operations', 'email_consent', { enabled }, confirmed),
    onSuccess: () => preferences.refetch(),
  });
  if (!pilotOrigin || !preferences.data?.enabled && !pilot.data?.member) return null;
  return <Card>
    <T type="h3">파일럿 이메일 안내</T>
    <T>동의하면 운영자가 확인된 이메일 주소로 중요한 약속 안내를 보내요. 언제든지 해제할 수 있어요.</T>
    {preferences.data && <Button label={preferences.data.enabled ? '이메일 안내 해제' : '이메일 안내에 동의'}
      variant="secondary" busy={change.isPending} onPress={() => change.mutate(!preferences.data.enabled)} />}
    <ErrorText error={preferences.error ?? change.error} />
  </Card>;
}
