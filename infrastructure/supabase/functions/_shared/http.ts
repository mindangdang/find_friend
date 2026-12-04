import { createClient } from 'npm:@supabase/supabase-js@2';
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';

export const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, content-type, apikey, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

export function json(payload: unknown, status = 200) {
  return Response.json(payload, { status, headers: { ...cors, 'Cache-Control': 'no-store' } });
}

export function serviceClient(): SupabaseClient {
  const url = Deno.env.get('SUPABASE_URL');
  const legacyKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const keys = Deno.env.get('SUPABASE_SECRET_KEYS');
  const secret = keys ? (JSON.parse(keys) as { default?: string }).default : undefined;
  if (!url || !(secret ?? legacyKey)) throw new Error('Service configuration missing');
  return createClient(url, (secret ?? legacyKey)!, { auth: { persistSession: false, autoRefreshToken: false } });
}
