import type { z } from 'zod';
import { supabase } from './client';
import type { RpcBody } from './contracts';
import { reportBrowserFailure } from '@/lib/monitoring';

export type JsonRpc = 'app_query' | 'app_command' | 'experience_catalog' | 'experience_catalog_write'
  | 'group_recruitment' | 'meeting_intent' | 'universal_intent' | 'intent_catalog' | 'friend_discovery' | 'lightning_read' | 'lightning_write' | 'transit_consent'
  | 'contact_privacy' | 'discovery_preferences' | 'invite_readiness' | 'social_profile' | 'social_story'
  | 'situation_home' | 'v7_discovery' | 'v7_proposal' | 'v7_relationship' | 'v7_market'
  | 'social_pods' | 'experience_connections' | 'activity_demand' | 'experience_follow' | 'activity_connections' | 'discovery_preview' | 'joint_experience' | 'partner_business'
  | 'socialing' | 'socialing_shares' | 'socialing_benefits' | 'friend_group' | 'friend_group_conversation' | 'friend_commitment' | 'friend_points' | 'friend_activity' | 'friend_program' | 'program_exchange' | 'v82_people' | 'experience_partner' | 'experience_query' | 'experience_command' | 'group_experience_read' | 'group_experience_write' | 'content_operation' | 'content_operation_write' | 'pilot_access' | 'pilot_operations' | 'my_activity_facts';

export async function rpcOutput<Schema extends z.ZodType>(
  rpc: JsonRpc, action: string, body: RpcBody, schema: Schema,
): Promise<z.output<Schema>> {
  const { data, error, status } = await supabase.rpc(rpc, { action, body });
  if (error && (status === 0 || status >= 500)) reportBrowserFailure('rpc_transport');
  if (error) throw new Error(error.code === 'P0001' ? error.message : '연결 상태를 확인한 뒤 다시 시도해 주세요.');
  const parsed = schema.safeParse(data);
  if (!parsed.success) {
    reportBrowserFailure('rpc_contract');
    throw new Error('최신 정보를 읽지 못했어요. 잠시 후 다시 시도해 주세요.');
  }
  return parsed.data;
}
