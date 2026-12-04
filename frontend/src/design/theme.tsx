import { createContext, useContext, useEffect, useState } from 'react';
import { AccessibilityInfo, Platform, useColorScheme } from 'react-native';
import * as Haptics from 'expo-haptics';
import type { ReactNode } from 'react';
import { dark, light } from './tokens';

const Theme = createContext(light);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const colors = useColorScheme() === 'dark' ? dark : light;
  return <Theme.Provider value={colors}>{children}</Theme.Provider>;
}

export function useColors() {
  return useContext(Theme);
}

export function useReduceTransparency() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    if (Platform.OS === 'web') {
      const preference = globalThis.matchMedia?.('(prefers-reduced-transparency: reduce)');
      if (!preference) return;
      const sync = () => setReduced(preference.matches);
      sync();
      preference.addEventListener('change', sync);
      return () => preference.removeEventListener('change', sync);
    }
    let mounted = true;
    const preference = Platform.OS === 'ios' ? AccessibilityInfo.isReduceTransparencyEnabled() : AccessibilityInfo.isHighTextContrastEnabled();
    void preference.then((value) => { if (mounted) setReduced(value); }).catch(() => {});
    const subscription = Platform.OS === 'ios'
      ? AccessibilityInfo.addEventListener('reduceTransparencyChanged', setReduced)
      : AccessibilityInfo.addEventListener('highTextContrastChanged', setReduced);
    return () => { mounted = false; subscription.remove(); };
  }, []);
  return reduced;
}

export function feedback(kind: 'selection' | 'success' = 'selection') {
  if (Platform.OS === 'web') return;
  const response = kind === 'success' ? Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success) : Haptics.selectionAsync();
  void response.catch(() => {});
}
