import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';
import { Keyboard } from 'react-native';
import { observeDiscoverySearch } from '@/lib/product-observation';

export function useSearchInput(uid: string, initial: string, initialBudget?: string) {
  const historyKey = 'discovery-recent:' + uid;
  const [draft, setDraft] = useState(initial);
  const [query, setQuery] = useState(initial);
  const [recent, setRecent] = useState<string[]>([]);
  useEffect(() => {
    if (uid && (initial || initialBudget !== undefined)) observeDiscoverySearch();
  }, [uid, initial, initialBudget]);
  useEffect(() => {
    if (!uid) return;
    let current = true;
    void AsyncStorage.getItem(historyKey).then((raw) => {
      const values: unknown = JSON.parse(raw ?? '[]');
      if (current && Array.isArray(values)) setRecent(values.filter((item) => typeof item === 'string').slice(0, 5));
    }).catch(() => undefined);
    return () => { current = false; };
  }, [historyKey, uid]);

  useEffect(() => {
    if (draft.trim() === query) return;
    const timer = setTimeout(() => {
      setQuery(draft.trim());
    }, draft.trim() ? 300 : 0);
    return () => clearTimeout(timer);
  }, [draft, query]);

  function clearRecent() {
    setRecent([]);
    void AsyncStorage.removeItem(historyKey).catch(() => undefined);
  }

  function clearDraft() {
    setDraft('');
    setQuery('');
  }

  function submit(next: string) {
    const value = next.trim();
    setDraft(value);
    setQuery(value);
    Keyboard.dismiss();
    if (!uid || !value) return;
    observeDiscoverySearch();
    const values = [value, ...recent.filter((item) => item !== value)].slice(0, 5);
    setRecent(values);
    void AsyncStorage.setItem(historyKey, JSON.stringify(values)).catch(() => undefined);
  }

  return { draft, setDraft, query, recent, clearRecent, clearDraft, submit };
}
