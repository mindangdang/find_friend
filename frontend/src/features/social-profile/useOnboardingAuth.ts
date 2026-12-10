import { useRef, useState } from 'react';
import { createMockAccount, signInSeedAccount, supabase } from '@/lib/api';
import { mockMode } from '@/lib/config';
import { startOAuth } from './oauth';

export function useOnboardingAuth(uid: string | null, accounts: string | undefined, resetRegistration: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [codeSent, setCodeSent] = useState(false);
  const [demoMode, setDemoMode] = useState(false);
  const [selectedUid, setSelectedUid] = useState<string>();
  const accountPicker = mockMode && (demoMode || accounts === '1' && selectedUid !== uid);
  const pendingAction = useRef(false);

  async function run(work: () => Promise<void>) {
    if (pendingAction.current) return;
    pendingAction.current = true;
    setBusy(true);
    setError(undefined);
    try { await work(); }
    catch (reason) { setError(reason); }
    finally { pendingAction.current = false; setBusy(false); }
  }
  function connectSeed(slot: number) {
    void run(async () => {
      setSelectedUid(await signInSeedAccount(slot));
      setDemoMode(false);
    });
  }
  async function signOut() {
    const { error: signout } = await supabase.auth.signOut({ scope: 'local' });
    if (signout) throw new Error('로그아웃을 완료하지 못했어요.');
  }
  function openNew() {
    void run(async () => {
      if (uid) await signOut();
      setSelectedUid(await createMockAccount());
      setDemoMode(false);
      resetRegistration();
    });
  }
  function emailCode() {
    void run(async () => {
      const { error: issue } = codeSent ? await supabase.auth.verifyOtp({ email: email.trim(), token: code.trim(), type: 'email' })
        : await supabase.auth.signInWithOtp({ email: email.trim() });
      if (issue) throw new Error('이메일 주소와 로그인 코드를 확인해 주세요.');
      setCodeSent(true);
    });
  }

  return { accountPicker, busy, error, email, setEmail, code, setCode, codeSent, setCodeSent,
    setDemoMode, connectSeed, openNew, emailCode, oauthLogin: (...args: Parameters<typeof startOAuth>) => void run(() => startOAuth(...args)), signOut: () => void run(signOut) };
}
