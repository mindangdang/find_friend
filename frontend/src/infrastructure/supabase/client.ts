import 'react-native-url-polyfill/auto';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient } from '@supabase/supabase-js';
import { focusManager } from '@tanstack/react-query';
import { AppState, Platform } from 'react-native';
import { apiKey, apiUrl } from '@/lib/config';
import type { Database } from './database.types';

export const supabase = createClient<Database>(apiUrl || 'http://127.0.0.1:54321', apiKey || 'unconfigured', {
  auth: { ...(Platform.OS !== 'web' ? { storage: AsyncStorage } : {}), persistSession: true, autoRefreshToken: true, detectSessionInUrl: Platform.OS === 'web' },
});

if (Platform.OS !== 'web') {
  AppState.addEventListener('change', (state) => {
    focusManager.setFocused(state === 'active');
    if (state === 'active') void supabase.auth.startAutoRefresh();
    else void supabase.auth.stopAutoRefresh();
  });
}

