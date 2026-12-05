import { router } from 'expo-router';
import type { IntentSearch } from '@/features/meeting-intents/contract';
import { useApp } from '@/lib/api';

export function openGroupSearch(criteria: IntentSearch) {
  router.push({ pathname: '/group-discovery', params: { searchId: useApp.getState().saveSearch(criteria) } });
}
