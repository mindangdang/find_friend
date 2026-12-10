import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { z } from 'zod';
import { rpcOutput } from '@/infrastructure/supabase/rpc';
import { queryClient, supabase } from '@/lib/api';
import { apiKey, apiUrl, pilotOrigin } from '@/lib/config';
import { reportBrowserFailure } from '@/lib/monitoring';

const policyUrl = z.url().refine((url) => new URL(url).protocol === 'https:').nullable();
const status = z.object({
  member: z.boolean(), matching: z.boolean(), payment: z.boolean(), identity: z.boolean(), face: z.boolean(),
  consented: z.boolean(), policyVersion: z.string().nullable(), termsUrl: policyUrl, privacyUrl: policyUrl,
});
export const confirmed = z.object({ ok: z.literal(true) });
export type PilotStatus = z.infer<typeof status>;

export function usePilotAccess(uid: string | null) {
  return useQuery({
    queryKey: [uid, 'pilot_access'], enabled: Boolean(uid && pilotOrigin),
    queryFn: () => rpcOutput('pilot_access', 'status', {}, status),
  });
}

export function usePilotVisit(uid: string | null, active?: boolean) {
  useEffect(() => {
    if (pilotOrigin && uid && active) void rpcOutput('pilot_access', 'visit', {}, confirmed).catch(() => {});
  }, [uid, active]);
}

export async function refreshPilot(uid: string) {
  await Promise.all(['self', 'pilot_access', 'pilot_photo'].map((key) =>
    queryClient.invalidateQueries({ queryKey: [uid, key] })));
}

export async function verification<Schema extends z.ZodType>(
  action: string, schema: Schema, body: Record<string, string> | Uint8Array<ArrayBuffer> = {},
): Promise<z.output<Schema>> {
  const { data } = await supabase.auth.getSession();
  if (!data.session) throw new Error('다시 로그인해 주세요.');
  const jpeg = body instanceof Uint8Array;
  const response = await fetch(apiUrl + '/functions/v1/pilot-verification?' + new URLSearchParams({ action, ...(jpeg ? { consent: '1' } : {}) }), {
    method: 'POST', body: jpeg ? body : JSON.stringify(body),
    headers: {
      apikey: apiKey, Authorization: 'Bearer ' + data.session.access_token,
      'Content-Type': jpeg ? 'image/jpeg' : 'application/json',
    },
  }).catch((error: unknown) => {
    reportBrowserFailure('pass_gateway');
    throw error;
  });
  if (response.status >= 500) reportBrowserFailure('pass_gateway');
  if (!response.ok) throw new Error(response.status === 503
    ? '본인인증 공급자 설정을 기다리고 있어요.' : '요청을 완료하지 못했어요. 다시 시도하거나 고객지원에 문의해 주세요.');
  return schema.parse(await response.json());
}
